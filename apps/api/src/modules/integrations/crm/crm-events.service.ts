import { Injectable } from '@nestjs/common';
import {
  CRM_RETRYABLE_STATUSES,
  PERMISSIONS,
  type CrmEventView,
  type CrmLogEntryView,
  type Paginated,
  type PermissionCode,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { CrmOutboxService } from './crm-outbox.service.js';
import { toEventView, toLogView } from './crm-views.js';
import type { CrmEventsQueryDto, CrmLogQueryDto } from './crm.dto.js';

const P = PERMISSIONS;

/** Условие области: организации целиком или филиалы (записи уровня организации — только для области «организация»). */
function scopeWhere(
  ctx: AccessContext,
  permission: PermissionCode,
): { organizationId?: { in: string[] }; OR?: object[] } | null | 'all' {
  const f = ctx.scopeFilter(permission);
  if (f.kind === 'none') return null;
  if (f.kind === 'all') return 'all';
  return {
    OR: [
      ...(f.organizationIds.length ? [{ organizationId: { in: f.organizationIds } }] : []),
      ...(f.branchIds.length ? [{ branchId: { in: f.branchIds } }] : []),
    ],
  };
}

function range(from?: string, to?: string) {
  return from || to
    ? { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) }
    : undefined;
}

/** Журнал интеграции и очередь событий (ТЗ 2.4.5), ручной повтор с защитой от дублей. */
@Injectable()
export class CrmEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: CrmOutboxService,
  ) {}

  async listLog(ctx: AccessContext, q: CrmLogQueryDto): Promise<Paginated<CrmLogEntryView>> {
    const scope = scopeWhere(ctx, P.INTEGRATIONS_CRM_LOG_READ);
    if (!scope) throw AppException.forbidden();
    const where: Prisma.IntegrationLogWhereInput = {
      ...(scope === 'all' ? {} : scope),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.outboxEventId ? { outboxEventId: q.outboxEventId } : {}),
      ...(q.externalId ? { externalId: q.externalId } : {}),
      ...(range(q.from, q.to) ? { createdAt: range(q.from, q.to) } : {}),
    } as Prisma.IntegrationLogWhereInput;
    const [total, rows] = await Promise.all([
      this.prisma.integrationLog.count({ where }),
      this.prisma.integrationLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(toLogView),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async listEvents(ctx: AccessContext, q: CrmEventsQueryDto): Promise<Paginated<CrmEventView>> {
    const scope = scopeWhere(ctx, P.INTEGRATIONS_CRM_LOG_READ);
    if (!scope) throw AppException.forbidden();
    const where = {
      ...(scope === 'all' ? {} : scope),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.branchId ? { branchId: q.branchId } : {}),
      ...(q.childId ? { childId: q.childId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(range(q.from, q.to) ? { createdAt: range(q.from, q.to) } : {}),
    } as Prisma.IntegrationOutboxEventWhereInput;
    const [total, rows] = await Promise.all([
      this.prisma.integrationOutboxEvent.count({ where }),
      this.prisma.integrationOutboxEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(toEventView),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  private canSee(
    ctx: AccessContext,
    permission: PermissionCode,
    e: { organizationId: string; branchId: string | null },
  ) {
    return (
      ctx.canAccess(permission, { organizationId: e.organizationId }) ||
      (!!e.branchId &&
        ctx.canAccess(permission, { organizationId: e.organizationId, branchId: e.branchId }))
    );
  }

  /**
   * Ручной повтор (ТЗ 2.4.5) из FAILED / FAILED_RETRY / NOT_CONNECTED. Переданное (SENT) событие
   * не повторяется — защита от дублей. Счётчик попыток сбрасывается, история остаётся в журнале.
   */
  async retry(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
    permissions: { read: PermissionCode; retry: PermissionCode } = {
      read: P.INTEGRATIONS_CRM_LOG_READ,
      retry: P.INTEGRATIONS_CRM_RETRY,
    },
  ): Promise<CrmEventView> {
    const event = await this.prisma.integrationOutboxEvent.findUnique({ where: { id } });
    if (!event || !this.canSee(ctx, permissions.read, event))
      throw AppException.notFound('Событие не найдено');
    if (!this.canSee(ctx, permissions.retry, event)) throw AppException.forbidden();
    if (event.status === 'SENT')
      throw AppException.conflict(
        'Событие уже передано в CRM — повтор не выполняется (защита от дублей)',
      );
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationOutboxEvent.updateMany({
        where: { id, status: { in: [...CRM_RETRYABLE_STATUSES] } },
        data: { status: 'PENDING', attempts: 0, nextAttemptAt: null, lockedUntil: null },
      });
      if (updated.count === 0)
        throw AppException.conflict('Событие сейчас обрабатывается или не подлежит повтору');
      await this.outbox.log(tx, {
        organizationId: event.organizationId,
        branchId: event.branchId,
        provider: event.provider,
        action: 'MANUAL_RETRY',
        kind: event.kind,
        status: 'PENDING',
        actorId: user.id,
        outboxEventId: event.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.crm.retry',
          entityType: 'IntegrationOutboxEvent',
          entityId: event.id,
          organizationId: event.organizationId,
          branchId: event.branchId,
          data: { kind: event.kind, fromStatus: event.status },
          client,
        },
        tx,
      );
    });
    return toEventView(await this.outbox.dispatchOne(id));
  }
}
