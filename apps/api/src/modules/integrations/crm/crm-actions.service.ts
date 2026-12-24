import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRM_CONNECTION_STATUS_LABELS,
  CRM_EVENT_STATUS_LABELS,
  PERMISSIONS,
  type CrmActionKind,
  type CrmActionResult,
  type CrmBulkPreview,
  type CrmBulkRecipientView,
  type CrmBulkResult,
  type CrmConnectionStatus,
  type CrmEventView,
  type CrmLeadLinkView,
  type CrmLeadLookupResult,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type IntegrationOutboxEvent } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../../children-parents/shared/access.policy.js';
import { CrmAdapterRegistry, primaryProviderOf } from './crm-adapter.registry.js';
import { CRM_REF_ENTITY_CHILD, CRM_REF_SOURCE, CrmOutboxService } from './crm-outbox.service.js';
import { toEventView } from './crm-views.js';
import type { CrmActionDto, CrmBulkPreviewDto, CrmBulkSendDto } from './crm.dto.js';
import { actionKey, bulkKey } from './dedupe.js';

const P = PERMISSIONS;

function messageFor(e: IntegrationOutboxEvent): string {
  if (e.status === 'NOT_CONNECTED')
    return 'Интеграция не подключена — действие сохранено в журнале, в CRM не передано';
  if (e.status === 'SENT') return 'Действие передано в CRM';
  if (e.status === 'FAILED_RETRY')
    return `Временная ошибка CRM, будет повтор: ${e.lastError ?? ''}`.trim();
  if (e.status === 'FAILED') return `Ошибка CRM: ${e.lastError ?? ''}`.trim();
  return CRM_EVENT_STATUS_LABELS[e.status];
}

/**
 * Коммуникации через внешнюю CRM (ТЗ 2.4.2, 2.4.5) и связь «лид ↔ ребёнок» (ТЗ 2.4.4).
 * Собственной телефонии/мессенджера нет: действие передаётся адаптеру CRM; результат и ошибка
 * возвращаются честно. Без подключения — «Интеграция не подключена», сообщение не помечается отправленным.
 */
@Injectable()
export class CrmActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly outbox: CrmOutboxService,
    private readonly registry: CrmAdapterRegistry,
  ) {}

  private async connectionStatus(organizationId: string): Promise<CrmConnectionStatus> {
    const primary = await primaryProviderOf(this.prisma, organizationId);
    if (primary === 'NONE') return 'NOT_CONNECTED';
    const c = await this.prisma.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: primary } },
      select: { status: true },
    });
    return c?.status ?? 'NOT_CONNECTED';
  }

  async act(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    kind: CrmActionKind,
    dto: CrmActionDto,
    client: ClientInfo,
  ): Promise<CrmActionResult> {
    const scope = await this.policy.assertChild(ctx, childId, P.CLIENT_WORK_MANAGE);
    const dedupeKey = actionKey(user.id, dto.requestKey);
    const existing = await this.prisma.integrationOutboxEvent.findUnique({ where: { dedupeKey } });
    if (existing) {
      if (existing.childId !== childId || existing.kind !== kind)
        throw new AppException(
          'IDEMPOTENCY_KEY_REUSED',
          'Ключ запроса уже использован для другого действия',
          HttpStatus.CONFLICT,
        );
      return { event: toEventView(existing), duplicate: true, message: messageFor(existing) };
    }
    if (dto.parentId) {
      const rel = await this.prisma.childParentRelation.findFirst({
        where: { childId, parentId: dto.parentId },
        select: { parentId: true },
      });
      if (!rel) throw AppException.badRequest('Родитель не связан с ребёнком');
    }
    if (dto.taskId) {
      const task = await this.prisma.task.findUnique({
        where: { id: dto.taskId },
        select: { childId: true },
      });
      if (!task || task.childId !== childId)
        throw AppException.badRequest('Задача не относится к ребёнку');
    }
    if (dto.branchId && !scope.branchIds.includes(dto.branchId))
      throw AppException.badRequest('Ребёнок не прикреплён к филиалу');
    const branchId =
      dto.branchId ??
      scope.branchIds.find((b) =>
        ctx.canAccess(P.CLIENT_WORK_MANAGE, { organizationId: scope.organizationId, branchId: b }),
      ) ??
      scope.branchIds[0] ??
      null;

    const { event, created } = await this.prisma.$transaction(async (tx) => {
      const res = await this.outbox.enqueue(tx, {
        organizationId: scope.organizationId,
        branchId,
        kind,
        entityType: 'Child',
        entityId: childId,
        childId,
        payload: {
          parentId: dto.parentId ?? null,
          taskId: dto.taskId ?? null,
          comment: dto.comment ?? null,
        },
        dedupeKey,
        requestedById: user.id,
      });
      if (res.created)
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'integrations.crm.action_requested',
            entityType: 'Child',
            entityId: childId,
            organizationId: scope.organizationId,
            branchId,
            data: {
              kind,
              eventId: res.event.id,
              status: res.event.status,
              taskId: dto.taskId ?? null,
            },
            client,
          },
          tx,
        );
      return res;
    });
    // Вызов CRM — вне транзакции (недоступность CRM не откатывает и не блокирует запись действия).
    const final =
      created && event.status === 'PENDING' ? await this.outbox.dispatchOne(event.id) : event;
    return { event: toEventView(final), duplicate: !created, message: messageFor(final) };
  }

  /** История действий и событий CRM по ребёнку (результат и ошибка видны в рабочем месте). */
  async childEvents(ctx: AccessContext, childId: string): Promise<CrmEventView[]> {
    await this.policy.assertChild(ctx, childId, P.CLIENT_WORK_MANAGE);
    const rows = await this.prisma.integrationOutboxEvent.findMany({
      where: { childId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map(toEventView);
  }

  // -------------------------------------------------------------------------
  // Рассылки: только явным действием с предпросмотром получателей (ТЗ 2.4.5)
  // -------------------------------------------------------------------------

  private async recipients(
    ctx: AccessContext,
    childIds: string[],
  ): Promise<CrmBulkRecipientView[]> {
    const rows = await this.prisma.child.findMany({
      where: { id: { in: childIds } },
      select: {
        id: true,
        organizationId: true,
        lastName: true,
        firstName: true,
        archivedAt: true,
        branches: { select: { branchId: true } },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return childIds.map((id) => {
      const c = byId.get(id);
      const branchIds = c?.branches.map((b) => b.branchId) ?? [];
      const visible =
        !!c && ctx.canAccessAny(P.CLIENT_WORK_BULK_REMINDERS, c.organizationId, branchIds);
      if (!c || !visible)
        return {
          childId: id,
          childName: '',
          organizationId: '',
          branchId: null,
          eligible: false,
          reason: 'Ребёнок не найден или вне области доступа',
        };
      const branchId =
        branchIds.find((b) =>
          ctx.canAccess(P.CLIENT_WORK_BULK_REMINDERS, {
            organizationId: c.organizationId,
            branchId: b,
          }),
        ) ??
        branchIds[0] ??
        null;
      return {
        childId: id,
        childName: `${c.lastName} ${c.firstName}`,
        organizationId: c.organizationId,
        branchId,
        eligible: !c.archivedAt,
        reason: c.archivedAt ? 'Карточка в архиве' : null,
      };
    });
  }

  async bulkPreview(ctx: AccessContext, dto: CrmBulkPreviewDto): Promise<CrmBulkPreview> {
    const recipients = await this.recipients(ctx, dto.childIds);
    const orgs = [...new Set(recipients.filter((r) => r.eligible).map((r) => r.organizationId))];
    const connections = await Promise.all(
      orgs.map(async (organizationId) => {
        const status = await this.connectionStatus(organizationId);
        return { organizationId, status, statusLabel: CRM_CONNECTION_STATUS_LABELS[status] };
      }),
    );
    return {
      kind: dto.kind,
      connections,
      recipients,
      eligibleCount: recipients.filter((r) => r.eligible).length,
    };
  }

  async bulkSend(
    ctx: AccessContext,
    user: RequestUser,
    dto: CrmBulkSendDto,
    client: ClientInfo,
  ): Promise<CrmBulkResult> {
    const preview = await this.bulkPreview(ctx, dto);
    const eligible = preview.recipients.filter((r) => r.eligible);
    if (eligible.length === 0) throw AppException.badRequest('Нет получателей для рассылки');
    const results = await this.prisma.$transaction(async (tx) => {
      const out: { event: IntegrationOutboxEvent; created: boolean }[] = [];
      for (const r of eligible) {
        const res = await this.outbox.enqueue(tx, {
          organizationId: r.organizationId,
          branchId: r.branchId,
          kind: dto.kind,
          entityType: 'Child',
          entityId: r.childId,
          childId: r.childId,
          payload: { comment: dto.comment ?? null, bulkRequestKey: dto.requestKey },
          dedupeKey: bulkKey(user.id, dto.requestKey, r.childId),
          requestedById: user.id,
        });
        if (!res.created && (res.event.kind !== dto.kind || res.event.childId !== r.childId))
          throw new AppException(
            'IDEMPOTENCY_KEY_REUSED',
            'Ключ запроса уже использован для другой рассылки',
            HttpStatus.CONFLICT,
          );
        out.push(res);
      }
      const created = out.filter((o) => o.created).length;
      if (created > 0)
        for (const orgId of new Set(eligible.map((r) => r.organizationId)))
          await this.audit.record(
            {
              actorUserId: user.id,
              action: 'integrations.crm.bulk_requested',
              entityType: 'IntegrationOutboxEvent',
              organizationId: orgId,
              data: {
                kind: dto.kind,
                recipients: out.filter((o) => o.created && o.event.organizationId === orgId).length,
              },
              client,
            },
            tx,
          );
      return out;
    });
    const created = results.filter((r) => r.created).length;
    const notConnected = results.filter((r) => r.event.status === 'NOT_CONNECTED').length;
    return {
      kind: dto.kind,
      created,
      duplicates: results.length - created,
      skipped: preview.recipients.length - eligible.length,
      connections: preview.connections,
      message:
        notConnected === results.length
          ? 'Интеграция не подключена — рассылка сохранена в журнале, сообщения не отправлены'
          : `Поставлено в очередь CRM: ${results.length - notConnected}`,
      events: results.map((r) => toEventView(r.event)),
    };
  }

  // -------------------------------------------------------------------------
  // Лид CRM ↔ ребёнок (ТЗ 2.4.4)
  // -------------------------------------------------------------------------

  private assertOrgTrials(ctx: AccessContext, organizationId: string) {
    const f = ctx.scopeFilter(P.TRIALS_MANAGE);
    if (f.kind === 'none') throw AppException.forbidden();
    if (f.kind === 'all' || f.organizationIds.includes(organizationId)) return;
    return f.branchIds;
  }

  /** Данные лида для записи на пробное. Контакты возвращаются только в ответе и нигде не сохраняются. */
  async lookupLead(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    externalId: string,
  ): Promise<CrmLeadLookupResult> {
    if (!/^\d{1,18}$/.test(externalId)) throw AppException.badRequest('ID лида — число');
    const branchIds = this.assertOrgTrials(ctx, organizationId);
    if (branchIds) {
      const n = await this.prisma.branch.count({
        where: { id: { in: branchIds }, organizationId },
      });
      if (n === 0) throw AppException.forbidden();
    }
    // Связь ищется в пределах организации: у каждой организации свой аккаунт CRM.
    const ref = await this.prisma.externalReference.findFirst({
      where: {
        source: CRM_REF_SOURCE,
        entityType: CRM_REF_ENTITY_CHILD,
        externalId,
        organizationId,
      },
      select: { entityId: true },
    });
    let linkedChildId: string | null = null;
    if (ref) {
      try {
        const info = await this.policy.assertChild(ctx, ref.entityId, P.CHILDREN_READ);
        linkedChildId = info.organizationId === organizationId ? info.id : null;
      } catch {
        linkedChildId = null;
      }
    }
    const adapter = await this.registry.forOrganization(organizationId);
    const res = await adapter.fetchLead(externalId);
    await this.outbox.log(this.prisma, {
      organizationId,
      provider: adapter.provider ?? 'AMOCRM',
      action: 'LEAD_LOOKUP',
      externalId,
      status: res.outcome,
      error:
        res.outcome === 'ERROR' ? res.error : res.outcome === 'NOT_CONNECTED' ? res.message : null,
      actorId: user.id,
    });
    switch (res.outcome) {
      case 'FOUND':
        return { status: 'FOUND', message: 'Лид найден', lead: res.lead, linkedChildId };
      case 'NOT_FOUND':
        return { status: 'NOT_FOUND', message: 'Лид не найден в CRM', lead: null, linkedChildId };
      case 'NOT_CONNECTED':
        return { status: 'NOT_CONNECTED', message: res.message, lead: null, linkedChildId };
      case 'ERROR':
        return { status: 'ERROR', message: res.error, lead: null, linkedChildId };
    }
  }

  /** Связь ребёнка с лидом по внешнему ID. Автоматического создания/слияния детей нет (Q-CRM-03). */
  async linkLead(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    leadExternalId: string,
    client: ClientInfo,
  ): Promise<CrmLeadLinkView> {
    const scope = await this.policy.assertChild(ctx, childId, P.TRIALS_MANAGE);
    // Уникальность связи — в пределах организации ребёнка (частичный UNIQUE в БД).
    const key = {
      source: CRM_REF_SOURCE,
      entityType: CRM_REF_ENTITY_CHILD,
      externalId: leadExternalId,
      organizationId: scope.organizationId,
    };
    const existing = await this.prisma.externalReference.findFirst({ where: key });
    if (existing) {
      if (existing.entityId !== childId)
        throw AppException.conflict('Лид уже связан с другим ребёнком');
      return {
        childId,
        provider: 'AMOCRM',
        leadExternalId,
        createdAt: existing.createdAt.toISOString(),
      };
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.externalReference.create({ data: { ...key, entityId: childId } });
        await this.outbox.log(tx, {
          organizationId: scope.organizationId,
          provider: 'AMOCRM',
          action: 'LEAD_LINKED',
          externalId: leadExternalId,
          status: 'OK',
          actorId: user.id,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'integrations.crm.lead_linked',
            entityType: 'Child',
            entityId: childId,
            organizationId: scope.organizationId,
            data: { provider: 'AMOCRM', leadExternalId },
            client,
          },
          tx,
        );
        return created;
      });
      return {
        childId,
        provider: 'AMOCRM',
        leadExternalId,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw AppException.conflict('Лид уже связан с другим ребёнком');
      throw error;
    }
  }
}
