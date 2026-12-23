import { createHash } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  PERMISSIONS,
  REPORT_AUDIT_ACTIONS,
  REPORT_EXPORT_CONTENT_TYPE,
  type BaseReportRunRequest,
  type ReportExportView,
  type ReportQuery,
  type ReportResult,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type ReportExport } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AccessControlService } from '../../access-control/access-control.service.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { AuditService } from '../../audit/audit.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { BaseReportsService } from './base-reports.service.js';
import type { ExportRequestDto } from './reports.dto.js';
import { buildReportWorkbook, exportFileName } from './report-excel.js';
import { ReportEngineService } from './report-engine.service.js';
import { ReportTemplatesService } from './report-templates.service.js';

export const ANALYTICS_EXPORT_QUEUE = 'analytics-export';
const P = PERMISSIONS;
/** Фоновая выгрузка может выполняться дольше интерактивного отчёта (ТЗ 3). */
const EXPORT_TIMEOUT_MS = 120_000;

/** Нормализованный источник выгрузки; именно он хранится в `report_exports.query`. */
export type ExportSpec =
  | { source: 'query'; query: ReportQuery }
  | { source: 'base'; key: string; request: BaseReportRunRequest };

/** Детерминированная сериализация: JSONB меняет порядок ключей, сравнение не должно от него зависеть. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export interface ExportFile {
  buffer: Buffer;
  fileName: string;
  contentType: string;
}

export type ExportOutcome =
  { kind: 'file'; file: ExportFile; rowCount: number } | { kind: 'job'; export: ReportExportView };

/**
 * Выгрузка отчётов в Excel (ТЗ 2.5.1, ТЗ 3). Небольшие отчёты отдаются файлом сразу; большие — фоновое
 * задание BullMQ (`analytics-export`) со статусом, уведомлением и скачиванием только владельцем.
 * И синхронный, и фоновый путь заново проверяют права и область пользователя и используют те же
 * фильтры, что JSON-ответ (один и тот же `ReportResult`).
 */
@Injectable()
export class ReportExportsService {
  private readonly logger = new Logger(ReportExportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: ReportEngineService,
    private readonly base: BaseReportsService,
    private readonly templates: ReportTemplatesService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly access: AccessControlService,
    private readonly notifications: NotificationsService,
    @InjectQueue(ANALYTICS_EXPORT_QUEUE) private readonly queue: Queue,
  ) {}

  private view(e: ReportExport): ReportExportView {
    return {
      id: e.id,
      organizationId: e.organizationId,
      title: e.title,
      status: e.status,
      rowCount: e.rowCount,
      error: e.error,
      downloadable: e.status === 'DONE' && e.fileId !== null,
      createdAt: e.createdAt.toISOString(),
      finishedAt: e.finishedAt?.toISOString() ?? null,
    };
  }

  private async resultOf(
    ctx: AccessContext,
    spec: ExportSpec,
    options: { limit: number; timeoutMs?: number },
  ): Promise<ReportResult> {
    return spec.source === 'query'
      ? this.engine.run(ctx, spec.query, options)
      : this.base.run(ctx, spec.key, spec.request, options);
  }

  private canExportIn(ctx: AccessContext, organizationId: string): boolean {
    const f = ctx.scopeFilter(P.ANALYTICS_REPORTS_EXPORT);
    return ctx.canAccessAny(
      P.ANALYTICS_REPORTS_EXPORT,
      organizationId,
      f.kind === 'scoped' ? f.branchIds : [],
    );
  }

  // --------------------------------------------------------------------------- запрос

  async request(
    ctx: AccessContext,
    user: RequestUser,
    dto: ExportRequestDto,
    client: ClientInfo,
  ): Promise<ExportOutcome> {
    const sources = [dto.query, dto.baseReport, dto.templateId].filter((x) => x !== undefined);
    if (sources.length !== 1)
      throw AppException.validation([
        {
          field: 'query',
          messages: ['Укажите ровно один источник: запрос, базовый отчёт или шаблон'],
        },
      ]);

    // Организация выгрузки: из шаблона, явная или единственная доступная; всегда проверяется доступ.
    let spec: ExportSpec;
    let organizationId: string;
    let title: string;
    if (dto.templateId) {
      const { query, template } = await this.templates.toQuery(ctx, user, dto.templateId, dto);
      organizationId = template.organizationId;
      spec = { source: 'query', query };
      title = template.name;
    } else {
      const requested =
        dto.organizationId ?? dto.query?.organizationId ?? dto.baseReport?.organizationId;
      organizationId = await resolveOrganizationForRequest(
        this.prisma,
        ctx,
        P.ANALYTICS_REPORTS_EXPORT,
        requested,
      );
      if (dto.query) {
        const { page: _p, pageSize: _s, ...q } = dto.query;
        spec = { source: 'query', query: { ...(q as ReportQuery), organizationId } };
        title = 'Отчёт конструктора';
      } else {
        const { key, page: _p, pageSize: _s, ...req } = dto.baseReport!;
        spec = {
          source: 'base',
          key,
          request: { ...(req as BaseReportRunRequest), organizationId },
        };
        title = key;
      }
    }
    if (!this.canExportIn(ctx, organizationId))
      throw AppException.notFound('Организация не найдена');
    // Организация выгрузки = организация данных: без неё запрос шире файла в хранилище.
    if (spec.source === 'query') spec.query.organizationId = organizationId;
    else spec.request.organizationId = organizationId;

    // Идемпотентность: повтор того же запроса возвращает ту же фоновую выгрузку.
    const specJson = canonicalJson(spec);
    const existing = await this.prisma.reportExport.findUnique({
      where: { requestedById_requestKey: { requestedById: user.id, requestKey: dto.requestKey } },
    });
    if (existing) return this.replay(existing, specJson);

    // Быстрая проверка по каталогу/правам до любой работы (ошибки — 400/403 сразу).
    if (spec.source === 'query') this.engine.validate(ctx, spec.query);

    try {
      const result = await this.resultOf(ctx, spec, { limit: this.engine.limits.syncExportRows });
      const buffer = await buildReportWorkbook(result);
      await this.audit.record({
        actorUserId: user.id,
        action: REPORT_AUDIT_ACTIONS.EXPORT_COMPLETED,
        entityType: 'ReportExport',
        organizationId,
        data: { dataset: result.dataset, rows: result.rows.length, mode: 'sync' },
        client,
      });
      return {
        kind: 'file',
        file: { buffer, fileName: exportFileName(result), contentType: REPORT_EXPORT_CONTENT_TYPE },
        rowCount: result.rows.length,
      };
    } catch (error) {
      // Слишком большой отчёт (строки/время) — фоновая выгрузка; остальные ошибки — как есть.
      if (!(error instanceof AppException) || error.code !== 'PAYLOAD_TOO_LARGE') throw error;
    }
    return {
      kind: 'job',
      export: await this.enqueue(user, organizationId, dto.requestKey, spec, title, client),
    };
  }

  private replay(existing: ReportExport, specJson: string): ExportOutcome {
    if (canonicalJson(existing.query) !== specJson)
      throw AppException.conflictCode(
        'IDEMPOTENCY_KEY_REUSED',
        'Ключ идемпотентности уже использован для другого запроса выгрузки',
      );
    return { kind: 'job', export: this.view(existing) };
  }

  private async enqueue(
    user: RequestUser,
    organizationId: string,
    requestKey: string,
    spec: ExportSpec,
    title: string,
    client: ClientInfo,
  ): Promise<ReportExportView> {
    let row: ReportExport;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.reportExport.create({
          data: {
            organizationId,
            requestedById: user.id,
            requestKey,
            query: spec as unknown as Prisma.InputJsonValue,
            title: title.slice(0, 200),
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: REPORT_AUDIT_ACTIONS.EXPORT_REQUESTED,
            entityType: 'ReportExport',
            entityId: created.id,
            organizationId,
            data: {
              source: spec.source,
              digest: createHash('sha256').update(canonicalJson(spec)).digest('hex'),
            },
            client,
          },
          tx,
        );
        return created;
      });
    } catch (error) {
      // Гонка двух одинаковых запросов: вторая вставка нарушает уникальность — отдаём первую.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.reportExport.findUniqueOrThrow({
          where: { requestedById_requestKey: { requestedById: user.id, requestKey } },
        });
        const replayed = this.replay(existing, canonicalJson(spec));
        return (replayed as { export: ReportExportView }).export;
      }
      throw error;
    }
    try {
      await this.queue.add(
        'export',
        { exportId: row.id },
        {
          jobId: row.id,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 100,
          removeOnFail: 100,
        },
      );
    } catch (error) {
      this.logger.warn({ err: error }, 'Не удалось поставить выгрузку в очередь');
      await this.prisma.reportExport.update({
        where: { id: row.id },
        data: {
          status: 'FAILED',
          error: 'Очередь недоступна, повторите позже',
          finishedAt: new Date(),
        },
      });
      throw new AppException(
        'SERVICE_UNAVAILABLE',
        'Очередь выгрузок недоступна, повторите позже',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return this.view(row);
  }

  // --------------------------------------------------------------------------- выполнение (BullMQ)

  /** Выполняет фоновую выгрузку. Идемпотентно: завершённая/проваленная выгрузка не повторяется. */
  async process(exportId: string): Promise<void> {
    const claimed = await this.prisma.reportExport.updateMany({
      where: { id: exportId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (claimed.count !== 1) return;
    const row = await this.prisma.reportExport.findUniqueOrThrow({ where: { id: exportId } });
    try {
      // Права проверяются заново: за время ожидания доступ мог быть отозван.
      const ctx = await this.access.loadContext(row.requestedById);
      if (!ctx.has(P.ANALYTICS_REPORTS_EXPORT) || !this.canExportIn(ctx, row.organizationId))
        throw AppException.forbidden('Доступ к выгрузке отозван');
      const spec = row.query as unknown as ExportSpec;
      const result = await this.resultOf(ctx, spec, {
        limit: this.engine.limits.maxExportRows,
        timeoutMs: EXPORT_TIMEOUT_MS,
      });
      const buffer = await buildReportWorkbook(result);
      const key = this.storage.buildObjectKey({
        organizationId: row.organizationId,
        category: 'report-exports',
      });
      await this.storage.putObject(key, buffer, REPORT_EXPORT_CONTENT_TYPE);
      try {
        await this.prisma.$transaction(async (tx) => {
          const file = await tx.storedFile.create({
            data: {
              organizationId: row.organizationId,
              storageKey: key,
              originalName: exportFileName(result),
              contentType: REPORT_EXPORT_CONTENT_TYPE,
              sizeBytes: buffer.length,
              checksumSha256: createHash('sha256').update(buffer).digest('hex'),
              category: 'report-export',
              uploadedById: row.requestedById,
            },
          });
          await tx.reportExport.update({
            where: { id: row.id },
            data: {
              status: 'DONE',
              fileId: file.id,
              rowCount: result.rows.length,
              finishedAt: new Date(),
              error: null,
            },
          });
          await this.audit.record(
            {
              actorUserId: row.requestedById,
              action: REPORT_AUDIT_ACTIONS.EXPORT_COMPLETED,
              entityType: 'ReportExport',
              entityId: row.id,
              organizationId: row.organizationId,
              data: { dataset: result.dataset, rows: result.rows.length, mode: 'background' },
            },
            tx,
          );
        });
      } catch (error) {
        await this.storage.deleteObject(key).catch(() => undefined);
        throw error;
      }
      await this.notifications.notifyUsers([row.requestedById], {
        organizationId: row.organizationId,
        kind: 'REPORT_EXPORT_READY',
        title: 'Выгрузка отчёта готова',
        body: row.title,
        entityType: 'ReportExport',
        entityId: row.id,
        link: `/reports/exports/${row.id}`,
        dedupeKey: `report-export:${row.id}`,
      });
    } catch (error) {
      if (error instanceof AppException) {
        // Бизнес-ошибка (права, лимит, каталог) — повтор не поможет.
        await this.markFailed(row.id, error.message);
        return;
      }
      throw error;
    }
  }

  async markFailed(exportId: string, message: string): Promise<void> {
    const res = await this.prisma.reportExport.updateMany({
      where: { id: exportId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', error: message.slice(0, 500), finishedAt: new Date() },
    });
    if (res.count !== 1) return;
    const row = await this.prisma.reportExport.findUnique({ where: { id: exportId } });
    if (row)
      await this.audit.record({
        actorUserId: row.requestedById,
        action: REPORT_AUDIT_ACTIONS.EXPORT_FAILED,
        entityType: 'ReportExport',
        entityId: row.id,
        organizationId: row.organizationId,
        data: { reason: message.slice(0, 200) },
      });
  }

  // --------------------------------------------------------------------------- чтение (только владелец)

  private async owned(ctx: AccessContext, user: RequestUser, id: string): Promise<ReportExport> {
    const row = await this.prisma.reportExport.findFirst({ where: { id, requestedById: user.id } });
    if (!row || !this.canExportIn(ctx, row.organizationId))
      throw AppException.notFound('Выгрузка не найдена');
    return row;
  }

  async get(ctx: AccessContext, user: RequestUser, id: string): Promise<ReportExportView> {
    return this.view(await this.owned(ctx, user, id));
  }

  async list(ctx: AccessContext, user: RequestUser): Promise<ReportExportView[]> {
    const rows = await this.prisma.reportExport.findMany({
      where: { requestedById: user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.filter((r) => this.canExportIn(ctx, r.organizationId)).map((r) => this.view(r));
  }

  async download(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<{ stream: Awaited<ReturnType<StorageService['getObjectStream']>>; fileName: string }> {
    const row = await this.owned(ctx, user, id);
    if (row.status !== 'DONE' || !row.fileId) throw AppException.conflict('Выгрузка ещё не готова');
    const file = await this.prisma.storedFile.findUniqueOrThrow({ where: { id: row.fileId } });
    const stream = await this.storage.getObjectStream(file.storageKey);
    await this.audit.record({
      actorUserId: user.id,
      action: REPORT_AUDIT_ACTIONS.EXPORT_DOWNLOADED,
      entityType: 'ReportExport',
      entityId: row.id,
      organizationId: row.organizationId,
      client,
    });
    return { stream, fileName: file.originalName };
  }
}
