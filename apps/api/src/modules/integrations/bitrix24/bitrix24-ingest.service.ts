import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  BITRIX24_INBOUND_STATUS_LABELS,
  BITRIX24_RESULT_LABELS,
  PERMISSIONS,
  type Bitrix24EntityType,
  type Bitrix24InboundItemView,
  type Bitrix24InboundStatus,
  type Bitrix24ReasonCode,
  type Bitrix24ResultAction,
  type Paginated,
} from '@izumrud/shared';
import type { Queue } from 'bullmq';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  Prisma,
  type IntegrationConnection,
  type IntegrationInboundEvent,
} from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenService } from '../../children-parents/children/children.service.js';
import type { UpdateChildDto } from '../../children-parents/children/dto/child.dto.js';
import { dateOnly } from '../../children-parents/shared/normalize.js';
import { redactSecrets, safeErrorText } from '../crm/crm-adapter.js';
import { CrmAdapterRegistry } from '../crm/crm-adapter.registry.js';
import { CrmOutboxService } from '../crm/crm-outbox.service.js';
import { payloadDigest, verifyWebhookToken } from '../crm/webhook-auth.js';
import { isBitrix24Port } from './bitrix24.adapter.js';
import { mapEntity, type MappedCard } from './bitrix24.mapping.js';
import { readSettings } from './bitrix24.settings.js';
import {
  inboundEventKey,
  isStaleTimestamp,
  parseBitrix24Webhook,
  withoutAuth,
  type ParsedBitrix24Event,
} from './bitrix24.webhook.js';
import {
  buildCreateDto,
  Bitrix24DedupService,
  validateCreateDto,
} from './bitrix24-dedup.service.js';
import { IntegrationActorService } from './integration-actor.service.js';

export const BITRIX24_INBOUND_QUEUE = 'crm-inbound';
/** Число попыток обработки (BullMQ attempts и счётчик в БД совпадают); экспоненциальный backoff от 30 с. */
export const BITRIX24_JOB_ATTEMPTS = 5;
export const BITRIX24_JOB_BACKOFF_MS = 30_000;
const STALE_PROCESSING_MS = 5 * 60_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const P = PERMISSIONS;

export type ProcessState = 'DONE' | 'RETRY' | 'SKIP';

class LostClaimError extends Error {}

/**
 * Ограничитель записей об отказах: первый отказ окна (минута) на подключение — в журнал, остальные
 * только считаются; счётчик подавленных выводится в следующей записанной строке.
 */
export class RejectionThrottle {
  private readonly state = new Map<string, { windowStart: number; suppressed: number }>();

  constructor(private readonly windowMs = 60_000) {}

  register(connectionId: string, now: number): { log: boolean; suppressed: number } {
    const cur = this.state.get(connectionId);
    if (cur && now - cur.windowStart < this.windowMs) {
      cur.suppressed += 1;
      return { log: false, suppressed: 0 };
    }
    this.state.set(connectionId, { windowStart: now, suppressed: 0 });
    return { log: true, suppressed: cur?.suppressed ?? 0 };
  }
}

export function inboundItemView(row: IntegrationInboundEvent): Bitrix24InboundItemView {
  const status = row.status as Bitrix24InboundStatus;
  const result = row.resultAction as Bitrix24ResultAction | null;
  return {
    id: row.id,
    organizationId: row.organizationId,
    eventType: row.eventType,
    entityType: row.entityType as Bitrix24EntityType | null,
    entityExternalId: row.leadExternalId,
    status,
    statusLabel: BITRIX24_INBOUND_STATUS_LABELS[status] ?? row.status,
    attempts: row.attempts,
    resultAction: result,
    resultLabel: result ? (BITRIX24_RESULT_LABELS[result] ?? result) : null,
    childId: row.childId,
    error: row.error,
    receivedAt: row.receivedAt.toISOString(),
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    processedAt: row.processedAt?.toISOString() ?? null,
    canRerun: status === 'FAILED' || status === 'FAILED_RETRY',
  };
}

/**
 * Приём и обработка входящих событий Битрикс24 (Б2). Порядок: проверка источника (токен, постоянное время)
 * → запись события в `integration_inbound_events` (UNIQUE ключа идемпотентности: повторная доставка не
 * создаёт второе событие) → постановка в BullMQ → воркер получает сущность REST-вызовом, сопоставляет поля,
 * ищет дубли и создаёт/обновляет карточку в одной транзакции с аудитом. Каждый шаг пишется в журнал
 * `integration_log`. Тело запроса, токены и персональные данные не сохраняются и не логируются: только
 * идентификаторы.
 */
@Injectable()
export class Bitrix24IngestService {
  private readonly logger = new Logger(Bitrix24IngestService.name);
  private readonly rejections = new RejectionThrottle();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly outbox: CrmOutboxService,
    private readonly registry: CrmAdapterRegistry,
    private readonly children: ChildrenService,
    private readonly dedup: Bitrix24DedupService,
    private readonly actor: IntegrationActorService,
    @InjectQueue(BITRIX24_INBOUND_QUEUE) private readonly queue: Queue,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Приём вебхука
  // ---------------------------------------------------------------------------------------------

  async receive(
    connectionId: string,
    tokens: { header: string | null; query: string | null },
    body: unknown,
  ): Promise<{ accepted: boolean; duplicate: boolean; ignored: boolean }> {
    const unauthorized = () => AppException.unauthorized('Неверная подпись webhook');
    if (!UUID_RE.test(connectionId)) throw unauthorized();
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { id: connectionId },
    });
    if (!connection || connection.provider !== 'BITRIX24') throw unauthorized();

    const parsed = parseBitrix24Webhook(body);
    // Источник: application_token Битрикс24 из тела либо общий секрет из заголовка/параметра URL.
    const candidates = [parsed.applicationToken, tokens.header, tokens.query];
    const verified =
      connection.status !== 'DISABLED' &&
      candidates.some((t) => verifyWebhookToken(t, connection.webhookSecretHash));
    if (!verified) {
      // Неаутентифицированный трафик не должен раздувать журнал: не более одной строки в минуту на
      // подключение (со счётчиком подавленных отказов предыдущего окна); `kind` — фиксированный,
      // значения из запроса в журнал не попадают.
      const decision = this.rejections.register(connection.id, Date.now());
      if (decision.log) {
        await this.outbox.log(this.prisma, {
          organizationId: connection.organizationId,
          provider: 'BITRIX24',
          action: 'BITRIX24_REJECTED',
          kind: 'REJECTED',
          status: 'REJECTED',
          error:
            decision.suppressed > 0
              ? `Неверный или отсутствующий токен источника (ещё отклонено за прошлую минуту: ${decision.suppressed})`
              : 'Неверный или отсутствующий токен источника',
        });
        this.logger.warn(
          { connectionId: connection.id, suppressed: decision.suppressed },
          'Отклонён вебхук Битрикс24: неверный токен источника',
        );
      }
      throw unauthorized();
    }

    const entityRef = parsed.entityId
      ? `${parsed.entityType ?? 'ENTITY'}:${parsed.entityId}`
      : null;
    await this.outbox.log(this.prisma, {
      organizationId: connection.organizationId,
      provider: 'BITRIX24',
      action: 'BITRIX24_VERIFIED',
      kind: kindOf(parsed.eventName),
      externalId: entityRef,
      status: 'OK',
    });

    const settings = readSettings(connection.settings);
    const skipReason = this.skipReason(parsed, settings.eventTypes);
    const key = inboundEventKey(parsed, body, payloadDigest);
    const digest = payloadDigest(withoutAuth(body));

    const { row, created } = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.integrationInboundEvent.createManyAndReturn({
        data: [
          {
            connectionId: connection.id,
            organizationId: connection.organizationId,
            provider: 'BITRIX24',
            externalEventId: key,
            eventType: parsed.eventName.slice(0, 60) || 'unknown',
            leadExternalId: parsed.entityId,
            entityType: parsed.entityType,
            payloadDigest: digest,
            status: skipReason ? 'IGNORED' : 'RECEIVED',
            error: skipReason,
            processedAt: skipReason ? new Date() : null,
            resultAction: skipReason ? 'SKIPPED' : null,
          },
        ],
        skipDuplicates: true,
      });
      const inserted = rows[0];
      if (!inserted) {
        const existing = await tx.integrationInboundEvent.findUniqueOrThrow({
          where: {
            connectionId_externalEventId: { connectionId: connection.id, externalEventId: key },
          },
        });
        await this.outbox.log(tx, {
          organizationId: connection.organizationId,
          provider: 'BITRIX24',
          action: 'BITRIX24_DUPLICATE',
          kind: kindOf(parsed.eventName),
          externalId: entityRef,
          status: 'DUPLICATE',
          inboundEventId: existing.id,
        });
        return { row: existing, created: false };
      }
      await this.outbox.log(tx, {
        organizationId: connection.organizationId,
        provider: 'BITRIX24',
        action: skipReason ? 'BITRIX24_SKIPPED' : 'BITRIX24_RECEIVED',
        kind: kindOf(parsed.eventName),
        externalId: entityRef,
        status: skipReason ? 'IGNORED' : 'RECEIVED',
        error: skipReason,
        inboundEventId: inserted.id,
      });
      return { row: inserted, created: true };
    });

    if (!created) return { accepted: false, duplicate: true, ignored: false };
    if (skipReason) return { accepted: false, duplicate: false, ignored: true };
    await this.enqueue(row.id, row.id);
    return { accepted: true, duplicate: false, ignored: false };
  }

  private skipReason(parsed: ParsedBitrix24Event, enabled: readonly string[]): string | null {
    if (!parsed.eventType) return 'Тип события не поддерживается';
    if (!enabled.includes(parsed.eventType)) return 'Тип события отключён в настройках';
    if (!parsed.entityId || !parsed.entityType) return 'В событии нет идентификатора сущности';
    if (isStaleTimestamp(parsed.ts, Date.now()))
      return 'Метка времени события вне допустимого окна';
    return null;
  }

  /** Постановка в BullMQ. Сбой очереди не теряет событие: оно остаётся в БД и подбирается `requeueStale`. */
  async enqueue(inboundId: string, jobId: string): Promise<boolean> {
    try {
      await this.queue.add(
        'inbound',
        { inboundId },
        {
          jobId,
          attempts: BITRIX24_JOB_ATTEMPTS,
          backoff: { type: 'exponential', delay: BITRIX24_JOB_BACKOFF_MS },
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      );
      return true;
    } catch (error) {
      this.logger.warn(
        { inboundId, err: safeErrorText(error) },
        'Не удалось поставить событие Битрикс24 в очередь',
      );
      return false;
    }
  }

  /** Подбор «зависших» событий (потерянное задание очереди / сбой Redis). Вызывается планировщиком. */
  async requeueStale(now = new Date(), limit = 50): Promise<number> {
    const rows = await this.prisma.integrationInboundEvent.findMany({
      where: {
        provider: 'BITRIX24',
        OR: [
          { status: 'RECEIVED', receivedAt: { lt: new Date(now.getTime() - 2 * 60_000) } },
          { status: 'FAILED_RETRY', lastAttemptAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
          {
            status: 'PROCESSING',
            lastAttemptAt: { lt: new Date(now.getTime() - STALE_PROCESSING_MS) },
          },
        ],
      },
      orderBy: { receivedAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    const bucket = Math.floor(now.getTime() / (5 * 60_000));
    let queued = 0;
    for (const r of rows) if (await this.enqueue(r.id, `${r.id}:s${bucket}`)) queued += 1;
    return queued;
  }

  // ---------------------------------------------------------------------------------------------
  // Обработка (воркер)
  // ---------------------------------------------------------------------------------------------

  private async claim(id: string, now = new Date()): Promise<IntegrationInboundEvent | null> {
    const stale = new Date(now.getTime() - STALE_PROCESSING_MS);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE integration_inbound_events
         SET status = 'PROCESSING', attempts = attempts + 1, last_attempt_at = ${now}
       WHERE id = ${id}::uuid AND provider = 'BITRIX24'
         AND (status IN ('RECEIVED', 'FAILED_RETRY')
              OR (status = 'PROCESSING' AND last_attempt_at < ${stale}))
      RETURNING id`;
    if (rows.length === 0) return null;
    return this.prisma.integrationInboundEvent.findUnique({ where: { id } });
  }

  /**
   * Обработка одного входящего события. Возвращает RETRY, если нужен повтор (воркер выбрасывает ошибку для
   * backoff BullMQ); DONE — событие завершено (успешно или конечной ошибкой); SKIP — уже обработано/захвачено.
   * Идемпотентно: повторный вызов для завершённого события ничего не делает.
   */
  async process(id: string): Promise<{ state: ProcessState }> {
    const row = await this.claim(id);
    if (!row) return { state: 'SKIP' };
    try {
      return await this.run(row);
    } catch (error) {
      if (error instanceof LostClaimError) return { state: 'SKIP' };
      // Непредвиденная ошибка (БД, сеть): без текста исключения в журнале — оно может содержать данные.
      this.logger.warn(
        { inboundId: row.id, err: safeErrorText(error) },
        'Сбой обработки события Битрикс24',
      );
      return this.retryOrFail(row, 'Внутренняя ошибка обработки', undefined);
    }
  }

  private async run(row: IntegrationInboundEvent): Promise<{ state: ProcessState }> {
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { id: row.connectionId },
    });
    if (!connection || connection.status === 'DISABLED')
      return this.fail(row, 'Подключение Битрикс24 отключено или удалено');
    if (!row.entityType || !row.leadExternalId)
      return this.fail(row, 'В событии нет идентификатора сущности');
    const entityType = row.entityType as Bitrix24EntityType;
    const settings = readSettings(connection.settings);

    const adapter = this.registry.forConnection(connection);
    if (!isBitrix24Port(adapter))
      return this.fail(row, 'Не подключено: REST-вебхук Битрикс24 не задан или недействителен');

    const fetched = await adapter.fetchEntity(entityType, row.leadExternalId);
    switch (fetched.outcome) {
      case 'NOT_FOUND':
        return this.fail(row, 'Сущность не найдена в Битрикс24 (возможно, удалена)');
      case 'NOT_CONNECTED':
        return this.fail(row, fetched.message);
      case 'PERMANENT_ERROR':
        await this.touchConnection(connection, fetched.error, !!fetched.connectionFailure);
        return this.fail(row, fetched.error);
      case 'TRANSIENT_ERROR':
        await this.touchConnection(connection, fetched.error, !!fetched.connectionFailure);
        return this.retryOrFail(row, fetched.error, undefined);
      case 'FOUND':
        break;
    }

    const mapped = mapEntity(fetched.entity, settings);
    if (!mapped.ok) return this.fail(row, mapped.reason, mapped.code);
    const card = mapped.card;

    const branch = await this.prisma.branch.findFirst({
      where: { id: card.branchId, organizationId: connection.organizationId },
      select: { id: true },
    });
    if (!branch)
      return this.fail(row, 'Филиал из соответствия не найден в организации', 'NO_BRANCH');

    const match = await this.dedup.find(
      connection.organizationId,
      entityType,
      row.leadExternalId,
      card,
    );
    const dto = buildCreateDto(card, match.existingParentId);
    const invalid = await validateCreateDto(dto);
    if (invalid.length > 0)
      return this.fail(row, `Недопустимые данные в полях: ${invalid.join(', ')}`, 'INVALID_FIELDS');

    const { decision } = match;
    if (decision.action !== 'CREATE' && match.matchedStatus === 'ARCHIVED')
      return this.fail(
        row,
        'Найдена карточка в архиве — восстановите её вручную и повторите',
        'ARCHIVED_MATCH',
      );
    if (decision.action === 'REVIEW')
      return this.fail(
        row,
        'Возможный дубль: ребёнок с такими ФИО и датой рождения уже есть (другой родитель) — проверьте вручную',
        'POSSIBLE_DUPLICATE',
      );

    try {
      switch (decision.action) {
        case 'UPDATE':
          return await this.updateExisting(row, connection, entityType, decision.childId, card);
        case 'LINK':
          return await this.linkExisting(
            row,
            connection,
            entityType,
            decision.childId,
            decision.via,
            match.existingParentId,
          );
        case 'CREATE':
          return await this.createNew(row, connection, entityType, dto, match.existingParentId);
      }
    } catch (error) {
      if (error instanceof LostClaimError) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        // Параллельная обработка того же ребёнка/сущности: повтор найдёт связь.
        return this.retryOrFail(row, 'Параллельное изменение, будет повтор', undefined);
      if (error instanceof AppException) {
        if (error.code === 'POSSIBLE_DUPLICATE')
          return this.fail(
            row,
            'Возможный дубль найден при создании — проверьте вручную',
            'POSSIBLE_DUPLICATE',
          );
        if (error.getStatus() < 500) return this.fail(row, safeErrorText(error.message));
      }
      throw error;
    }
  }

  // ---- действия ---------------------------------------------------------------------------------

  private async createNew(
    row: IntegrationInboundEvent,
    connection: IntegrationConnection,
    entityType: Bitrix24EntityType,
    dto: ReturnType<typeof buildCreateDto>,
    existingParentId: string | null,
  ): Promise<{ state: ProcessState }> {
    const actor = await this.actor.user();
    const ctx = this.actor.context(actor.id, connection.organizationId);
    const client = this.client(row);
    await this.children.create(ctx, actor, dto, client, {
      inTransaction: async (tx, created) => {
        await tx.integrationExternalLink.create({
          data: {
            organizationId: connection.organizationId,
            provider: 'BITRIX24',
            entityType,
            externalId: row.leadExternalId as string,
            childId: created.childId,
            parentId: created.parentId,
          },
        });
        await this.audit.record(
          {
            actorUserId: actor.id,
            action: 'integrations.bitrix24.child_created',
            entityType: 'Child',
            entityId: created.childId,
            organizationId: connection.organizationId,
            branchId: created.branchId,
            data: {
              provider: 'BITRIX24',
              crmEntityType: entityType,
              crmEntityId: row.leadExternalId,
              inboundEventId: row.id,
              parentReused: !!existingParentId,
            },
            client,
          },
          tx,
        );
        await this.finalize(tx, row, connection, 'CREATED', created.childId);
      },
    });
    return { state: 'DONE' };
  }

  private async linkExisting(
    row: IntegrationInboundEvent,
    connection: IntegrationConnection,
    entityType: Bitrix24EntityType,
    childId: string,
    via: 'IIN' | 'PARENT_PHONE_NAME',
    parentId: string | null,
  ): Promise<{ state: ProcessState }> {
    const actor = await this.actor.user();
    const client = this.client(row);
    await this.prisma.$transaction(async (tx) => {
      await tx.integrationExternalLink.create({
        data: {
          organizationId: connection.organizationId,
          provider: 'BITRIX24',
          entityType,
          externalId: row.leadExternalId as string,
          childId,
          parentId,
        },
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'integrations.bitrix24.child_linked',
          entityType: 'Child',
          entityId: childId,
          organizationId: connection.organizationId,
          data: {
            provider: 'BITRIX24',
            crmEntityType: entityType,
            crmEntityId: row.leadExternalId,
            inboundEventId: row.id,
            matchedBy: via,
          },
          client,
        },
        tx,
      );
      await this.finalize(tx, row, connection, 'LINKED', childId);
    });
    return { state: 'DONE' };
  }

  private async updateExisting(
    row: IntegrationInboundEvent,
    connection: IntegrationConnection,
    entityType: Bitrix24EntityType,
    childId: string,
    card: MappedCard,
  ): Promise<{ state: ProcessState }> {
    const current = await this.prisma.child.findFirst({
      where: { id: childId, organizationId: connection.organizationId },
      select: { lastName: true, firstName: true, middleName: true, birthDate: true, iinHash: true },
    });
    if (!current) return this.fail(row, 'Связанная карточка не найдена');
    const patch: Partial<UpdateChildDto> = {};
    if (current.lastName !== card.child.lastName) patch.lastName = card.child.lastName;
    if (current.firstName !== card.child.firstName) patch.firstName = card.child.firstName;
    if (card.child.middleName && current.middleName !== card.child.middleName)
      patch.middleName = card.child.middleName;
    if (dateOnly(current.birthDate) !== card.child.birthDate)
      patch.birthDate = card.child.birthDate;
    // ИИН дополняется только в карточке без ИИН (существующий не перезаписывается).
    if (card.child.iin && !current.iinHash) patch.iin = card.child.iin;

    const actor = await this.actor.user();
    const client = this.client(row);
    if (Object.keys(patch).length === 0) {
      await this.prisma.$transaction((tx) =>
        this.finalize(tx, row, connection, 'SKIPPED', childId),
      );
      return { state: 'DONE' };
    }
    const ctx = this.actor.context(actor.id, connection.organizationId);
    await this.children.update(ctx, actor, childId, patch as UpdateChildDto, client);
    await this.prisma.$transaction(async (tx) => {
      await tx.integrationExternalLink.updateMany({
        where: {
          organizationId: connection.organizationId,
          provider: 'BITRIX24',
          entityType,
          externalId: row.leadExternalId as string,
        },
        data: { updatedAt: new Date() },
      });
      await this.audit.record(
        {
          actorUserId: actor.id,
          action: 'integrations.bitrix24.child_updated',
          entityType: 'Child',
          entityId: childId,
          organizationId: connection.organizationId,
          data: {
            provider: 'BITRIX24',
            crmEntityType: entityType,
            crmEntityId: row.leadExternalId,
            inboundEventId: row.id,
            changedFields: Object.keys(patch),
          },
          client,
        },
        tx,
      );
      await this.finalize(tx, row, connection, 'UPDATED', childId);
    });
    return { state: 'DONE' };
  }

  // ---- итоги ------------------------------------------------------------------------------------

  /** Фиксация успешного итога в транзакции вызывающего действия (событие, журнал, индикатор подключения). */
  private async finalize(
    tx: Prisma.TransactionClient,
    row: IntegrationInboundEvent,
    connection: IntegrationConnection,
    action: Bitrix24ResultAction,
    childId: string,
  ): Promise<void> {
    const now = new Date();
    const updated = await tx.integrationInboundEvent.updateMany({
      where: { id: row.id, status: 'PROCESSING' },
      data: { status: 'PROCESSED', resultAction: action, childId, error: null, processedAt: now },
    });
    // Захват потерян (другой воркер завершил событие): откат всей транзакции, дубля карточки не будет.
    if (updated.count === 0) throw new LostClaimError();
    await this.outbox.log(tx, {
      organizationId: connection.organizationId,
      provider: 'BITRIX24',
      action:
        action === 'CREATED'
          ? 'BITRIX24_CREATED'
          : action === 'UPDATED'
            ? 'BITRIX24_UPDATED'
            : action === 'LINKED'
              ? 'BITRIX24_LINKED'
              : 'BITRIX24_SKIPPED',
      kind: kindOf(row.eventType),
      externalId: externalRef(row),
      status: action,
      inboundEventId: row.id,
    });
    // Реальное событие обработано: источник и REST-доступ подтверждены.
    await tx.integrationConnection.updateMany({
      where: { id: connection.id, status: { not: 'DISABLED' } },
      data: { status: 'CONNECTED', lastSuccessAt: now, lastError: null },
    });
  }

  private async fail(
    row: IntegrationInboundEvent,
    reason: string,
    code?: Bitrix24ReasonCode,
  ): Promise<{ state: ProcessState }> {
    const text = redactSecrets(reason).slice(0, 1000);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationInboundEvent.updateMany({
        where: { id: row.id, status: 'PROCESSING' },
        data: { status: 'FAILED', error: text, processedAt: new Date() },
      });
      if (updated.count === 0) return;
      await this.outbox.log(tx, {
        organizationId: row.organizationId,
        provider: 'BITRIX24',
        action: 'BITRIX24_FAILED',
        kind: kindOf(row.eventType),
        externalId: externalRef(row),
        status: code ?? 'FAILED',
        error: text,
        inboundEventId: row.id,
      });
    });
    return { state: 'DONE' };
  }

  private async retryOrFail(
    row: IntegrationInboundEvent,
    reason: string,
    code: Bitrix24ReasonCode | undefined,
  ): Promise<{ state: ProcessState }> {
    if (row.attempts >= BITRIX24_JOB_ATTEMPTS)
      return this.fail(row, `${reason} (исчерпано попыток: ${row.attempts})`, code);
    const text = redactSecrets(reason).slice(0, 1000);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.integrationInboundEvent.updateMany({
        where: { id: row.id, status: 'PROCESSING' },
        data: { status: 'FAILED_RETRY', error: text },
      });
      if (updated.count === 0) return;
      await this.outbox.log(tx, {
        organizationId: row.organizationId,
        provider: 'BITRIX24',
        action: 'BITRIX24_RETRY',
        kind: kindOf(row.eventType),
        externalId: externalRef(row),
        status: 'FAILED_RETRY',
        error: `${text} (попытка ${row.attempts} из ${BITRIX24_JOB_ATTEMPTS})`,
        inboundEventId: row.id,
      });
    });
    return { state: 'RETRY' };
  }

  /** Сбой соединения (отказ в доступе, недоступность портала) отражается в индикаторе подключения. */
  private async touchConnection(
    connection: IntegrationConnection,
    error: string,
    connectionFailure: boolean,
  ): Promise<void> {
    if (!connectionFailure) return;
    await this.prisma.integrationConnection.updateMany({
      where: { id: connection.id, status: { not: 'DISABLED' } },
      data: {
        status: 'ERROR',
        lastErrorAt: new Date(),
        lastError: redactSecrets(error).slice(0, 1000),
      },
    });
  }

  private client(row: IntegrationInboundEvent): ClientInfo {
    return { ipAddress: null, userAgent: 'bitrix24-integration', requestId: row.id };
  }

  // ---------------------------------------------------------------------------------------------
  // Просмотр и ручной повтор (администратор)
  // ---------------------------------------------------------------------------------------------

  async list(
    ctx: AccessContext,
    q: {
      organizationId: string;
      status?: Bitrix24InboundStatus;
      entityId?: string;
      from?: string;
      to?: string;
      page: number;
      pageSize: number;
    },
  ): Promise<Paginated<Bitrix24InboundItemView>> {
    this.assertOrg(ctx, q.organizationId, P.INTEGRATIONS_CRM_LOG_READ);
    const where: Prisma.IntegrationInboundEventWhereInput = {
      organizationId: q.organizationId,
      provider: 'BITRIX24',
      ...(q.status ? { status: q.status } : {}),
      ...(q.entityId ? { leadExternalId: q.entityId } : {}),
      ...(q.from || q.to
        ? {
            receivedAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.integrationInboundEvent.count({ where }),
      this.prisma.integrationInboundEvent.findMany({
        where,
        orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(inboundItemView),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  /** Ручной повтор события в конечной ошибке. Дубля карточки не будет: поиск совпадений выполняется заново. */
  async rerun(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    client: ClientInfo,
  ): Promise<Bitrix24InboundItemView> {
    const row = await this.prisma.integrationInboundEvent.findFirst({
      where: { id, provider: 'BITRIX24' },
    });
    // Чужая организация — 404: существование события не раскрывается.
    if (!row || !ctx.canAccess(P.INTEGRATIONS_CRM_RETRY, { organizationId: row.organizationId }))
      throw AppException.notFound('Событие не найдено');
    if (row.status !== 'FAILED' && row.status !== 'FAILED_RETRY')
      throw AppException.conflict('Повторить можно только событие с ошибкой');
    const updated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.integrationInboundEvent.updateMany({
        where: { id: row.id, status: { in: ['FAILED', 'FAILED_RETRY'] } },
        data: { status: 'RECEIVED', attempts: 0, error: null, processedAt: null },
      });
      if (claim.count === 0) throw AppException.conflict('Событие уже взято в работу');
      await this.outbox.log(tx, {
        organizationId: row.organizationId,
        provider: 'BITRIX24',
        action: 'BITRIX24_RERUN',
        kind: kindOf(row.eventType),
        externalId: externalRef(row),
        status: 'RECEIVED',
        actorId: user.id,
        inboundEventId: row.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.bitrix24.rerun',
          entityType: 'IntegrationInboundEvent',
          entityId: row.id,
          organizationId: row.organizationId,
          data: { provider: 'BITRIX24', previousStatus: row.status },
          client,
        },
        tx,
      );
      return tx.integrationInboundEvent.findUniqueOrThrow({ where: { id: row.id } });
    });
    await this.enqueue(row.id, `${row.id}:r${Date.now()}`);
    return inboundItemView(updated);
  }

  private assertOrg(
    ctx: AccessContext,
    organizationId: string,
    permission: typeof P.INTEGRATIONS_CRM_LOG_READ,
  ): void {
    if (!ctx.canAccess(permission, { organizationId })) throw AppException.forbidden();
  }
}

function kindOf(eventName: string): string {
  return eventName
    .slice(0, 40)
    .toUpperCase()
    .replace(/[^A-Z_]/g, '_');
}

function externalRef(
  row: Pick<IntegrationInboundEvent, 'entityType' | 'leadExternalId'>,
): string | null {
  return row.leadExternalId ? `${row.entityType ?? 'ENTITY'}:${row.leadExternalId}` : null;
}
