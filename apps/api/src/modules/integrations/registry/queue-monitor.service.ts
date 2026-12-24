import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import {
  PERMISSIONS,
  type QueueCountsView,
  type QueueMonitorView,
  type RegistryProvider,
} from '@izumrud/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AppConfig } from '../../../config/app-config.service.js';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertNetworkScope } from '../../franchise/franchise-scope.js';
import { REDIS_CLIENT } from '../../queues/queues.module.js';
import { redactSecrets } from '../crm/crm-adapter.js';

const P = PERMISSIONS;

/** Очереди приложения (имена совпадают с registerQueue: system, scheduler, analytics-export). */
export const MONITORED_QUEUES = ['system', 'scheduler', 'analytics-export', 'crm-inbound'] as const;
const STATES = ['waiting', 'active', 'delayed', 'failed', 'completed'] as const;

/**
 * Мониторинг очередей (ТЗ 2.5.15): счётчики BullMQ по каждой очереди, очередь outbox CRM и события в конечной
 * ошибке. Только область «Сеть» (очереди общие для всех организаций). Ручной повтор неудавшегося задания
 * BullMQ записывается в аудит; текст причины сбоя очищается от токенов.
 */
@Injectable()
export class QueueMonitorService implements OnApplicationShutdown {
  private readonly queues = new Map<string, Queue>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close().catch(() => undefined)));
  }

  private queue(name: string): Queue {
    if (!(MONITORED_QUEUES as readonly string[]).includes(name))
      throw AppException.notFound('Очередь не найдена');
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.redis, prefix: this.config.get('QUEUE_PREFIX') });
      this.queues.set(name, q);
    }
    return q;
  }

  async overview(ctx: AccessContext): Promise<QueueMonitorView> {
    if (!ctx.has(P.INTEGRATIONS_QUEUES_READ)) throw AppException.forbidden();
    assertNetworkScope(ctx, P.INTEGRATIONS_QUEUES_READ);
    const bullQueues: QueueCountsView[] = [];
    for (const name of MONITORED_QUEUES) {
      const q = this.queue(name);
      const [counts, isPaused] = await Promise.all([q.getJobCounts(...STATES), q.isPaused()]);
      bullQueues.push({
        name,
        isPaused,
        counts: Object.fromEntries(
          STATES.map((s) => [s, counts[s] ?? 0]),
        ) as QueueCountsView['counts'],
      });
    }
    const [byStatus, dead] = await Promise.all([
      this.prisma.integrationOutboxEvent.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.integrationOutboxEvent.findMany({
        where: { status: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
    ]);
    return {
      bullQueues,
      crmOutbox: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
      deadEvents: dead.map((e) => ({
        id: e.id,
        organizationId: e.organizationId,
        provider: e.provider as RegistryProvider,
        kind: e.kind,
        attempts: e.attempts,
        lastError: e.lastError,
        updatedAt: e.updatedAt.toISOString(),
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  async failedJobs(ctx: AccessContext, queueName: string) {
    if (!ctx.has(P.INTEGRATIONS_QUEUES_READ)) throw AppException.forbidden();
    assertNetworkScope(ctx, P.INTEGRATIONS_QUEUES_READ);
    const jobs = await this.queue(queueName).getFailed(0, 49);
    return jobs.map((j) => ({
      id: j.id ?? null,
      name: j.name,
      attemptsMade: j.attemptsMade,
      failedReason: redactSecrets(j.failedReason ?? '').slice(0, 500),
      failedAt: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
    }));
  }

  async retryJob(
    ctx: AccessContext,
    user: RequestUser,
    queueName: string,
    jobId: string,
    client: ClientInfo,
  ) {
    if (!ctx.has(P.INTEGRATIONS_REGISTRY_MANAGE) || !ctx.has(P.INTEGRATIONS_QUEUES_READ))
      throw AppException.forbidden();
    assertNetworkScope(ctx, P.INTEGRATIONS_REGISTRY_MANAGE);
    assertNetworkScope(ctx, P.INTEGRATIONS_QUEUES_READ);
    const job = await this.queue(queueName).getJob(jobId);
    if (!job) throw AppException.notFound('Задание не найдено');
    if (!(await job.isFailed()))
      throw AppException.conflict('Повторить можно только задание в состоянии «Ошибка»');
    if (queueName === 'analytics-export') {
      // Выгрузка отчёта: процессор берёт только строки QUEUED/RUNNING, поэтому проваленную строку
      // возвращаем в очередь, иначе повтор «завершится успешно», а файл так и не появится.
      const exportId = (job.data as { exportId?: unknown } | undefined)?.exportId;
      if (typeof exportId !== 'string')
        throw AppException.conflict('Задание выгрузки без ссылки на выгрузку');
      const reset = await this.prisma.reportExport.updateMany({
        where: { id: exportId, status: 'FAILED' },
        data: { status: 'QUEUED', error: null, startedAt: null, finishedAt: null },
      });
      if (reset.count !== 1)
        throw AppException.conflict('Выгрузка уже не в состоянии «Ошибка» — запросите её заново');
    }
    try {
      await job.retry('failed');
    } catch (e) {
      const exportId = (job.data as { exportId?: unknown } | undefined)?.exportId;
      if (queueName === 'analytics-export' && typeof exportId === 'string')
        await this.prisma.reportExport.updateMany({
          where: { id: exportId, status: 'QUEUED' },
          data: { status: 'FAILED', error: 'Не удалось повторить задание', finishedAt: new Date() },
        });
      throw e;
    }
    // Для выгрузки отчёта в аудит пишутся её id и организация — чтобы повтор можно было соотнести.
    const retriedExportId = (job.data as { exportId?: unknown } | undefined)?.exportId;
    const exportRow =
      queueName === 'analytics-export' && typeof retriedExportId === 'string'
        ? await this.prisma.reportExport.findUnique({
            where: { id: retriedExportId },
            select: { id: true, organizationId: true },
          })
        : null;
    await this.audit.record({
      actorUserId: user.id,
      action: 'integrations.queue.job_retried',
      entityType: 'QueueJob',
      entityId: null,
      organizationId: exportRow?.organizationId ?? null,
      data: { queue: queueName, jobId, ...(exportRow ? { exportId: exportRow.id } : {}) },
      client,
    });
    return { queue: queueName, jobId, retried: true };
  }
}
