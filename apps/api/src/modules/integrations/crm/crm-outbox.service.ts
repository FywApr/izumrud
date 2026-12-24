import { Injectable, Logger } from '@nestjs/common';
import {
  CRM_EVENT_KIND_LABELS,
  CRM_EVENT_STATUS_LABELS,
  PERMISSIONS,
  type CrmEventKind,
  type CrmEventStatus,
} from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { usersWithPermissionIn } from '../../franchise/reporting/reporting-support.js';
import {
  Prisma,
  type IntegrationOutboxEvent,
  type IntegrationProvider,
} from '../../../generated/prisma/client.js';
import { deliver, safeErrorText, type CrmAdapter, type CrmEventEnvelope } from './crm-adapter.js';
import {
  CrmAdapterRegistry,
  isConnectionUsable,
  primaryProviderOf,
} from './crm-adapter.registry.js';
import { RETRY_POLICY, transitionAfter } from './retry-policy.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Источник связи «лид CRM ↔ ребёнок» в external_references (ТЗ 2.4.4: связь по внешним ID). */
export const CRM_REF_SOURCE = 'amocrm';
export const CRM_REF_ENTITY_CHILD = 'child';

export interface EnqueueInput {
  organizationId: string;
  branchId?: string | null;
  kind: string;
  entityType: string;
  entityId?: string | null;
  childId?: string | null;
  payload: Record<string, unknown>;
  dedupeKey: string;
  requestedById?: string | null;
}

export interface LogInput {
  organizationId: string;
  branchId?: string | null;
  provider?: IntegrationProvider | null;
  action: string;
  kind?: string | null;
  externalId?: string | null;
  status: string;
  error?: string | null;
  actorId?: string | null;
  outboxEventId?: string | null;
  inboundEventId?: string | null;
}

const NOT_CONNECTED_TEXT = CRM_EVENT_STATUS_LABELS.NOT_CONNECTED;

/**
 * Outbox интеграции с CRM (ТЗ 2.4.4, 2.4.5). Запись события — в транзакции вызывающей операции;
 * вызов CRM — всегда вне транзакций учёта, поэтому недоступность CRM не блокирует «Мою базу»,
 * посещаемость и финансы. Обработка: захват `FOR UPDATE SKIP LOCKED` + аренда (`locked_until`).
 */
@Injectable()
export class CrmOutboxService {
  private readonly logger = new Logger(CrmOutboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: CrmAdapterRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  async log(db: Db, entry: LogInput): Promise<void> {
    await db.integrationLog.create({
      data: {
        organizationId: entry.organizationId,
        branchId: entry.branchId ?? null,
        provider: entry.provider ?? null,
        action: entry.action,
        kind: entry.kind ?? null,
        externalId: entry.externalId?.slice(0, 100) ?? null,
        status: entry.status,
        error: entry.error?.slice(0, 1000) ?? null,
        actorId: entry.actorId ?? null,
        outboxEventId: entry.outboxEventId ?? null,
        inboundEventId: entry.inboundEventId ?? null,
      },
    });
  }

  /**
   * Основной CRM организации (Б1) и пригодность его подключения для отправки. Без пригодного подключения
   * (в т.ч. при NONE) событие получает статус NOT_CONNECTED — отправка не имитируется.
   */
  async target(
    db: Db,
    organizationId: string,
  ): Promise<{ provider: 'AMOCRM' | 'BITRIX24'; usable: boolean }> {
    const primary = await primaryProviderOf(db, organizationId);
    if (primary === 'NONE') return { provider: 'AMOCRM', usable: false };
    const c = await db.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: primary } },
      select: { status: true, credentialsEncrypted: true, baseUrl: true },
    });
    return { provider: primary, usable: isConnectionUsable(c) };
  }

  async isUsable(db: Db, organizationId: string): Promise<boolean> {
    return (await this.target(db, organizationId)).usable;
  }

  /**
   * Постановка события (идемпотентно по dedupe_key). Возвращает событие и признак создания.
   * Без пригодного подключения событие сохраняется со статусом NOT_CONNECTED — CRM не вызывается.
   */
  async enqueue(
    db: Db,
    input: EnqueueInput,
  ): Promise<{ event: IntegrationOutboxEvent; created: boolean }> {
    const { provider, usable } = await this.target(db, input.organizationId);
    const status: CrmEventStatus = usable ? 'PENDING' : 'NOT_CONNECTED';
    const rows = await db.integrationOutboxEvent.createManyAndReturn({
      data: [
        {
          organizationId: input.organizationId,
          branchId: input.branchId ?? null,
          provider,
          kind: input.kind,
          entityType: input.entityType,
          entityId: input.entityId ?? null,
          childId: input.childId ?? null,
          payload: input.payload as Prisma.InputJsonValue,
          dedupeKey: input.dedupeKey,
          status,
          lastError: usable ? null : NOT_CONNECTED_TEXT,
          requestedById: input.requestedById ?? null,
        },
      ],
      skipDuplicates: true,
    });
    const created = rows[0];
    if (!created) {
      const existing = await db.integrationOutboxEvent.findUniqueOrThrow({
        where: { dedupeKey: input.dedupeKey },
      });
      return { event: existing, created: false };
    }
    await this.log(db, {
      organizationId: created.organizationId,
      branchId: created.branchId,
      provider: created.provider,
      action: 'EVENT_QUEUED',
      kind: created.kind,
      status: created.status,
      error: usable ? null : NOT_CONNECTED_TEXT,
      actorId: input.requestedById ?? null,
      outboxEventId: created.id,
    });
    return { event: created, created: true };
  }

  // -------------------------------------------------------------------------
  // Обработка
  // -------------------------------------------------------------------------

  /** Захват пачки готовых к отправке событий (SKIP LOCKED — параллельные воркеры не пересекаются). */
  async claimBatch(limit: number, now = new Date()): Promise<IntegrationOutboxEvent[]> {
    const lease = new Date(now.getTime() + RETRY_POLICY.leaseMs);
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH c AS (
        SELECT id FROM integration_outbox_events
        WHERE (status IN ('PENDING', 'FAILED_RETRY') AND (next_attempt_at IS NULL OR next_attempt_at <= ${now}))
           OR (status = 'PROCESSING' AND locked_until < ${now})
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE integration_outbox_events e
         SET status = 'PROCESSING', attempts = e.attempts + 1, locked_until = ${lease}, updated_at = ${now}
        FROM c WHERE e.id = c.id
      RETURNING e.id`;
    if (ids.length === 0) return [];
    return this.prisma.integrationOutboxEvent.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Захват одного события (синхронная отправка действия пользователя / ручной повтор). */
  async claimOne(id: string, now = new Date()): Promise<IntegrationOutboxEvent | null> {
    const lease = new Date(now.getTime() + RETRY_POLICY.leaseMs);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE integration_outbox_events
         SET status = 'PROCESSING', attempts = attempts + 1, locked_until = ${lease}, updated_at = ${now}
       WHERE id = ${id}::uuid
         AND ((status IN ('PENDING', 'FAILED_RETRY') AND (next_attempt_at IS NULL OR next_attempt_at <= ${now}))
              OR (status = 'PROCESSING' AND locked_until < ${now}))
      RETURNING id`;
    if (rows.length === 0) return null;
    return this.prisma.integrationOutboxEvent.findUnique({ where: { id } });
  }

  /** Немедленная попытка отправки одного события; возвращает итоговое состояние. */
  async dispatchOne(id: string): Promise<IntegrationOutboxEvent> {
    const claimed = await this.claimOne(id);
    if (claimed) await this.process(claimed);
    return this.prisma.integrationOutboxEvent.findUniqueOrThrow({ where: { id } });
  }

  /** Обработка пачки (задание планировщика). Ошибка одного события не останавливает остальные. */
  async dispatchDue(limit = 50): Promise<{ processed: number }> {
    const batch = await this.claimBatch(limit);
    const adapters = new Map<string, CrmAdapter>();
    for (const event of batch) {
      try {
        let adapter = adapters.get(event.organizationId);
        if (!adapter) {
          adapter = await this.registry.forOrganization(event.organizationId);
          adapters.set(event.organizationId, adapter);
        }
        await this.process(event, adapter);
      } catch (error) {
        // Событие остаётся PROCESSING до истечения аренды и будет захвачено повторно.
        this.logger.warn(
          { eventId: event.id, err: safeErrorText(error) },
          'Ошибка обработки события CRM',
        );
      }
    }
    return { processed: batch.length };
  }

  async process(event: IntegrationOutboxEvent, adapterIn?: CrmAdapter): Promise<void> {
    const adapter = adapterIn ?? (await this.registry.forOrganization(event.organizationId));
    const envelope = await this.envelope(event);
    const outcome = await deliver(adapter, envelope);
    const now = new Date();
    const next = transitionAfter(outcome, event.attempts, now);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationOutboxEvent.updateMany({
        where: { id: event.id, status: 'PROCESSING' },
        data: {
          status: next.status,
          nextAttemptAt: next.nextAttemptAt,
          externalId: next.externalId ?? event.externalId,
          lastError: next.lastError?.slice(0, 1000) ?? null,
          sentAt: next.sentAt,
          lockedUntil: null,
        },
      });
      if (updated.count === 0) return; // событие отменено/перехвачено — результат не применяется
      await this.log(tx, {
        organizationId: event.organizationId,
        branchId: event.branchId,
        provider: event.provider,
        action: 'EVENT_DELIVERY',
        kind: event.kind,
        externalId: next.externalId ?? envelope.leadExternalId,
        status: next.status,
        error: next.lastError,
        outboxEventId: event.id,
      });
      if (adapter.provider)
        await this.touchConnection(tx, event.organizationId, outcome, now, event.provider);
      if (next.status === 'FAILED') await this.notifyDead(tx, event, next.lastError);
    });
  }

  /**
   * Конечная ошибка (dead): событие больше не повторяется автоматически — уведомляем ответственных за
   * интеграции организации и сети (ТЗ 2.5.15). Текст ошибки уже очищен от секретов; один раз на событие.
   */
  private async notifyDead(
    tx: Prisma.TransactionClient,
    event: IntegrationOutboxEvent,
    lastError: string | null,
  ): Promise<void> {
    const scope = { organizationId: event.organizationId, network: true };
    const recipients = [
      ...(await usersWithPermissionIn(tx, PERMISSIONS.INTEGRATIONS_REGISTRY_MANAGE, scope)),
      ...(await usersWithPermissionIn(tx, PERMISSIONS.INTEGRATIONS_CRM_RETRY, scope)),
    ];
    await this.notifications.notifyUsers(
      recipients,
      {
        organizationId: event.organizationId,
        kind: 'INTEGRATION_DEAD',
        title: 'Событие интеграции не доставлено',
        body: `Событие «${CRM_EVENT_KIND_LABELS[event.kind as CrmEventKind] ?? event.kind}» не удалось передать во внешнюю систему: ${(lastError ?? 'ошибка').slice(0, 300)}. Требуется ручной повтор.`,
        entityType: 'IntegrationOutboxEvent',
        entityId: event.id,
        link: '/integrations',
        dedupeKey: `integration-dead:${event.id}`,
      },
      tx,
    );
  }

  /** Индикатор соединения: успех → CONNECTED; сбой соединения → ERROR. Прочие ошибки не меняют статус. */
  async touchConnection(
    db: Db,
    organizationId: string,
    outcome: Awaited<ReturnType<typeof deliver>>,
    now: Date,
    provider: IntegrationProvider = 'AMOCRM',
  ): Promise<void> {
    const where = {
      organizationId,
      provider,
      status: { not: 'DISABLED' as const },
    };
    if (outcome.outcome === 'SENT') {
      await db.integrationConnection.updateMany({
        where,
        data: { status: 'CONNECTED', lastSuccessAt: now },
      });
    } else if (
      (outcome.outcome === 'TRANSIENT_ERROR' || outcome.outcome === 'PERMANENT_ERROR') &&
      outcome.connectionFailure
    ) {
      await db.integrationConnection.updateMany({
        where,
        data: { status: 'ERROR', lastErrorAt: now, lastError: outcome.error.slice(0, 1000) },
      });
    }
  }

  /** Данные для адаптера: связанный лид и (для обратной связи) текст тренера нужной версии. */
  async envelope(event: IntegrationOutboxEvent): Promise<CrmEventEnvelope> {
    const payload = { ...((event.payload ?? {}) as Record<string, unknown>) };
    let leadExternalId: string | null = null;
    if (event.childId && event.provider === 'BITRIX24') {
      // Битрикс24: связь «сущность → карточка» (Б2). Лид предпочтительнее сделки, сделка — контакта.
      const links = await this.prisma.integrationExternalLink.findMany({
        where: {
          organizationId: event.organizationId,
          provider: 'BITRIX24',
          childId: event.childId,
        },
        select: { entityType: true, externalId: true },
      });
      const order = ['LEAD', 'DEAL', 'CONTACT'];
      links.sort((a, b) => order.indexOf(a.entityType) - order.indexOf(b.entityType));
      const first = links[0];
      leadExternalId = first ? `${first.entityType}:${first.externalId}` : null;
    } else if (event.childId) {
      const ref = await this.prisma.externalReference.findFirst({
        where: {
          source: CRM_REF_SOURCE,
          entityType: CRM_REF_ENTITY_CHILD,
          entityId: event.childId,
          organizationId: event.organizationId,
        },
        orderBy: { createdAt: 'desc' },
        select: { externalId: true },
      });
      leadExternalId = ref?.externalId ?? null;
    }
    if (event.kind === 'TRIAL_FEEDBACK' && typeof payload.bookingId === 'string') {
      const revision = await this.prisma.trialFeedbackRevision.findFirst({
        where: {
          feedback: { trialBookingId: payload.bookingId },
          ...(typeof payload.version === 'number' ? { version: payload.version } : {}),
        },
        orderBy: { version: 'desc' },
        select: { comment: true, recommendations: true },
      });
      if (revision) {
        payload.comment = revision.comment;
        payload.recommendations = revision.recommendations;
      }
    }
    return {
      id: event.id,
      kind: event.kind,
      dedupeKey: event.dedupeKey,
      organizationId: event.organizationId,
      entityType: event.entityType,
      entityId: event.entityId,
      childId: event.childId,
      payload,
      leadExternalId,
    };
  }
}
