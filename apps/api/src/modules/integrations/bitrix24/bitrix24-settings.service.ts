import { Injectable } from '@nestjs/common';
import {
  BITRIX24_JOURNAL_ACTIONS,
  BITRIX24_MAPPING_KEYS,
  BITRIX24_STATUS_LABELS,
  PERMISSIONS,
  PRIMARY_CRM_PROVIDER_LABELS,
  type Bitrix24ConnectionStatus,
  type Bitrix24ConnectionView,
  type Bitrix24DryRunResult,
  type Bitrix24JournalEntryView,
  type Bitrix24PrimaryProviderView,
  type Bitrix24Settings,
  type CrmCheckResult,
  type CrmWebhookSecretResult,
  type Paginated,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type IntegrationConnection } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  credentialsContext,
  CrmAdapterRegistry,
  primaryProviderOf,
} from '../crm/crm-adapter.registry.js';
import { CrmOutboxService } from '../crm/crm-outbox.service.js';
import { SecretBoxService } from '../crm/secret-box.service.js';
import { generateWebhookSecret, hashWebhookSecret } from '../crm/webhook-auth.js';
import { isValidBitrix24RestUrl, portalOrigin } from './bitrix24.adapter.js';
import type {
  Bitrix24DryRunDto,
  Bitrix24JournalQueryDto,
  Bitrix24PrimaryProviderDto,
  Bitrix24SettingsDto,
  UpdateBitrix24ConnectionDto,
} from './bitrix24.dto.js';
import { mapEntity } from './bitrix24.mapping.js';
import { completenessIssues, readSettings, structuralIssues } from './bitrix24.settings.js';
import {
  buildCreateDto,
  Bitrix24DedupService,
  validateCreateDto,
} from './bitrix24-dedup.service.js';

const P = PERMISSIONS;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function bitrix24WebhookPath(connectionId: string): string {
  return `/api/v1/integrations/bitrix24/webhook/${connectionId}`;
}

/** Сохранённые настройки + частичное изменение из запроса (отсутствующий ключ — без изменений). */
export function mergeSettings(
  current: Bitrix24Settings,
  patch: Bitrix24SettingsDto | undefined,
): Bitrix24Settings {
  if (!patch) return current;
  const next: Bitrix24Settings = {
    ...current,
    mapping: { ...current.mapping },
    branch: { ...current.branch, map: { ...current.branch.map } },
  };
  if (patch.eventTypes) next.eventTypes = [...new Set(patch.eventTypes)];
  if (patch.childDefaultStatus) next.childDefaultStatus = patch.childDefaultStatus;
  if (patch.mapping)
    for (const key of BITRIX24_MAPPING_KEYS) {
      const v = patch.mapping[key];
      if (v !== undefined) next.mapping[key] = v === null || v === '' ? null : v;
    }
  if (patch.branch) {
    if (patch.branch.field !== undefined)
      next.branch.field =
        patch.branch.field === null || patch.branch.field === '' ? null : patch.branch.field;
    if (patch.branch.map !== undefined) next.branch.map = { ...patch.branch.map };
    if (patch.branch.defaultBranchId !== undefined)
      next.branch.defaultBranchId = patch.branch.defaultBranchId;
  }
  return next;
}

/**
 * Подключение организации к Битрикс24: настройки соответствия, секреты (только запись), основной CRM-провайдер,
 * пробный прогон и журнал. Область — организация (разрешения `integrations.crm.*`).
 */
@Injectable()
export class Bitrix24SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly secrets: SecretBoxService,
    private readonly outbox: CrmOutboxService,
    private readonly registry: CrmAdapterRegistry,
    private readonly dedup: Bitrix24DedupService,
  ) {}

  private async assertOrg(
    ctx: AccessContext,
    organizationId: string,
    permission: typeof P.INTEGRATIONS_CRM_CONFIGURE | typeof P.INTEGRATIONS_CRM_LOG_READ,
  ): Promise<void> {
    if (!ctx.canAccess(permission, { organizationId })) throw AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
  }

  private find(organizationId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: 'BITRIX24' } },
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Просмотр
  // ---------------------------------------------------------------------------------------------

  async get(ctx: AccessContext, organizationId: string): Promise<Bitrix24ConnectionView> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    return this.view(organizationId, await this.find(organizationId));
  }

  private async view(
    organizationId: string,
    c: IntegrationConnection | null,
  ): Promise<Bitrix24ConnectionView> {
    const settings = readSettings(c?.settings);
    const hasRest = !!c?.credentialsEncrypted;
    const hasToken = !!c?.webhookSecretHash;
    const issues = completenessIssues(settings);
    const missing: string[] = [];
    if (!hasRest) missing.push('restWebhookUrl');
    if (!hasToken) missing.push('applicationToken');
    if (issues.length > 0) missing.push('mapping');
    const status = (c?.status ?? 'NOT_CONNECTED') as Bitrix24ConnectionStatus;
    const [primary, grouped] = await Promise.all([
      primaryProviderOf(this.prisma, organizationId),
      this.prisma.integrationInboundEvent.groupBy({
        by: ['status'],
        where: { organizationId, provider: 'BITRIX24' },
        _count: { _all: true },
      }),
    ]);
    const n = (...s: string[]) =>
      grouped.filter((g) => s.includes(g.status)).reduce((a, g) => a + g._count._all, 0);
    return {
      organizationId,
      connectionId: c?.id ?? null,
      primaryProvider: primary,
      status,
      statusLabel: BITRIX24_STATUS_LABELS[status],
      portalUrl: c?.baseUrl ?? null,
      hasRestWebhookUrl: hasRest,
      hasApplicationToken: hasToken,
      missing,
      webhookPath: c ? bitrix24WebhookPath(c.id) : null,
      settings,
      settingsIssues: issues,
      lastCheckedAt: iso(c?.lastCheckedAt),
      lastSuccessAt: iso(c?.lastSuccessAt),
      lastErrorAt: iso(c?.lastErrorAt),
      lastError: c?.lastError ?? null,
      secretStorageAvailable: this.secrets.available,
      counters: {
        queued: n('RECEIVED', 'PROCESSING', 'FAILED_RETRY'),
        failed: n('FAILED'),
        processed: n('PROCESSED'),
      },
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Изменение
  // ---------------------------------------------------------------------------------------------

  async update(
    ctx: AccessContext,
    user: RequestUser,
    dto: UpdateBitrix24ConnectionDto,
    client: ClientInfo,
  ): Promise<Bitrix24ConnectionView> {
    const organizationId = dto.organizationId;
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    if (dto.restWebhookUrl && dto.clearRestWebhookUrl)
      throw AppException.badRequest('Нельзя одновременно задать и удалить REST-вебхук');
    if (dto.applicationToken && dto.clearApplicationToken)
      throw AppException.badRequest('Нельзя одновременно задать и удалить токен');
    if (dto.restWebhookUrl && !isValidBitrix24RestUrl(dto.restWebhookUrl))
      throw AppException.validation([
        {
          field: 'restWebhookUrl',
          messages: ['Ожидается адрес вида https://<портал>.bitrix24.<домен>/rest/<id>/<код>/'],
        },
      ]);
    if (dto.restWebhookUrl && !this.secrets.available)
      throw AppException.conflict(
        'На сервере не задан ключ шифрования доступов (INTEGRATION_SECRET_KEY) — REST-вебхук не сохранён',
      );

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`bitrix24-connection:${organizationId}`}))`;
      const current = await this.find(organizationId, tx);
      const merged = mergeSettings(readSettings(current?.settings), dto.settings);
      if (dto.settings) {
        const issues = structuralIssues(merged);
        if (issues.length > 0)
          throw AppException.validation(issues.map((m) => ({ field: 'settings', messages: [m] })));
        await this.assertBranchesInOrganization(tx, organizationId, merged);
        merged.revision = (current ? readSettings(current.settings).revision : 0) + 1;
      }

      const data: Prisma.IntegrationConnectionUncheckedUpdateInput = { updatedById: user.id };
      let hasRest = !!current?.credentialsEncrypted;
      let hasToken = !!current?.webhookSecretHash;
      if (dto.restWebhookUrl) {
        const enc = this.secrets.encrypt(
          JSON.stringify({ restWebhookUrl: dto.restWebhookUrl }),
          credentialsContext(organizationId, 'BITRIX24'),
        );
        data.credentialsEncrypted = enc.ciphertext;
        data.credentialsKeyVersion = enc.keyVersion;
        data.baseUrl = portalOrigin(dto.restWebhookUrl);
        hasRest = true;
      }
      if (dto.clearRestWebhookUrl) {
        data.credentialsEncrypted = null;
        data.credentialsKeyVersion = null;
        data.baseUrl = null;
        hasRest = false;
      }
      if (dto.applicationToken) {
        data.webhookSecretHash = hashWebhookSecret(dto.applicationToken);
        hasToken = true;
      }
      if (dto.clearApplicationToken) {
        data.webhookSecretHash = null;
        hasToken = false;
      }
      if (dto.settings) data.settings = merged as unknown as Prisma.InputJsonValue;

      const secretsChanged =
        !!dto.restWebhookUrl ||
        !!dto.clearRestWebhookUrl ||
        !!dto.applicationToken ||
        !!dto.clearApplicationToken;
      const disabled =
        dto.enabled === false || (dto.enabled === undefined && current?.status === 'DISABLED');
      let status: Bitrix24ConnectionStatus = (current?.status ??
        'NOT_CONNECTED') as Bitrix24ConnectionStatus;
      if (disabled) status = 'DISABLED';
      else if (!hasRest || !hasToken) status = 'NOT_CONNECTED';
      else if (
        secretsChanged ||
        status === 'DISABLED' ||
        status === 'NOT_CONNECTED' ||
        status === 'ERROR'
      )
        status = 'CONFIGURED';
      data.status = status;
      // Новые доступы сбрасывают прежнюю ошибку/успех: подтверждения относились к старым секретам.
      if (secretsChanged) {
        data.lastError = null;
        data.lastErrorAt = null;
        data.lastSuccessAt = null;
        data.lastCheckedAt = null;
      }

      const saved = current
        ? await tx.integrationConnection.update({ where: { id: current.id }, data })
        : await tx.integrationConnection.create({
            data: {
              ...(data as Prisma.IntegrationConnectionUncheckedCreateInput),
              organizationId,
              provider: 'BITRIX24',
              createdById: user.id,
            },
          });
      // В аудит — только факты изменения, без значений секретов и полей соответствия.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.bitrix24.updated',
          entityType: 'IntegrationConnection',
          entityId: saved.id,
          organizationId,
          data: {
            provider: 'BITRIX24',
            restWebhookUpdated: !!dto.restWebhookUrl,
            restWebhookCleared: !!dto.clearRestWebhookUrl,
            applicationTokenUpdated: !!dto.applicationToken,
            applicationTokenCleared: !!dto.clearApplicationToken,
            settingsRevision: dto.settings ? merged.revision : undefined,
            eventTypes: dto.settings ? merged.eventTypes : undefined,
            fromStatus: current?.status ?? null,
            toStatus: status,
          },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider: 'BITRIX24',
        action: 'BITRIX24_SETTINGS_UPDATED',
        status,
        actorId: user.id,
      });
      return saved;
    });
    return this.view(organizationId, row);
  }

  /** Филиалы из соответствия должны принадлежать этой организации (изоляция организаций). */
  private async assertBranchesInOrganization(
    tx: Prisma.TransactionClient,
    organizationId: string,
    s: Bitrix24Settings,
  ): Promise<void> {
    const ids = new Set(Object.values(s.branch.map));
    if (s.branch.defaultBranchId) ids.add(s.branch.defaultBranchId);
    if (ids.size === 0) return;
    const found = await tx.branch.count({ where: { id: { in: [...ids] }, organizationId } });
    if (found !== ids.size)
      throw AppException.validation([
        { field: 'settings.branch', messages: ['Филиал не найден в этой организации'] },
      ]);
  }

  /** Новый общий секрет источника событий (показывается один раз); передаётся как `?token=` в адресе вебхука. */
  async rotateWebhookSecret(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmWebhookSecretResult> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    const secret = generateWebhookSecret();
    const hash = hashWebhookSecret(secret);
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await this.find(organizationId, tx);
      const saved = await tx.integrationConnection.upsert({
        where: { organizationId_provider: { organizationId, provider: 'BITRIX24' } },
        create: {
          organizationId,
          provider: 'BITRIX24',
          webhookSecretHash: hash,
          createdById: user.id,
          updatedById: user.id,
        },
        update: {
          webhookSecretHash: hash,
          updatedById: user.id,
          ...(current?.credentialsEncrypted && current.status === 'NOT_CONNECTED'
            ? { status: 'CONFIGURED' as const }
            : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.bitrix24.webhook_secret_rotated',
          entityType: 'IntegrationConnection',
          entityId: saved.id,
          organizationId,
          data: { provider: 'BITRIX24' },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider: 'BITRIX24',
        action: 'BITRIX24_SETTINGS_UPDATED',
        status: 'SECRET_ROTATED',
        actorId: user.id,
      });
      return saved;
    });
    return { secret, webhookPath: bitrix24WebhookPath(row.id) };
  }

  // ---------------------------------------------------------------------------------------------
  // Проверка соединения
  // ---------------------------------------------------------------------------------------------

  async check(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmCheckResult> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    return this.checkAuthorized(user, organizationId, client);
  }

  /** Проверка REST-доступа (метод `profile`). Успех не переводит подключение в «Подключено» — это делает реальное событие. */
  async checkAuthorized(
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmCheckResult> {
    const connection = await this.find(organizationId);
    const adapter = this.registry.forConnection(connection);
    const outcome = await adapter.checkConnection();
    const now = new Date();
    let status = (connection?.status ?? 'NOT_CONNECTED') as Bitrix24ConnectionStatus;
    let error: string | null = null;
    if (outcome.outcome === 'NOT_CONNECTED') {
      error = outcome.message;
      if (status !== 'DISABLED') status = 'NOT_CONNECTED';
    } else if (outcome.outcome !== 'SENT') {
      status = 'ERROR';
      error = outcome.error;
    } else if (status === 'ERROR') status = 'CONFIGURED';
    await this.prisma.$transaction(async (tx) => {
      if (connection)
        await tx.integrationConnection.update({
          where: { id: connection.id },
          data: {
            status,
            lastCheckedAt: now,
            ...(status === 'ERROR'
              ? { lastErrorAt: now, lastError: error?.slice(0, 1000) ?? null }
              : {}),
            ...(outcome.outcome === 'SENT' ? { lastError: null } : {}),
          },
        });
      await this.outbox.log(tx, {
        organizationId,
        provider: 'BITRIX24',
        action: 'CONNECTION_CHECK',
        status: outcome.outcome === 'SENT' ? 'OK' : status,
        error,
        actorId: user.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.bitrix24.checked',
          entityType: 'IntegrationConnection',
          entityId: connection?.id ?? null,
          organizationId,
          data: { status },
          client,
        },
        tx,
      );
    });
    return {
      status,
      statusLabel: BITRIX24_STATUS_LABELS[status],
      ok: outcome.outcome === 'SENT',
      error,
      checkedAt: now.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Основной CRM-провайдер (Б1)
  // ---------------------------------------------------------------------------------------------

  async getPrimary(
    ctx: AccessContext,
    organizationId: string,
  ): Promise<Bitrix24PrimaryProviderView> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    return this.primaryView(organizationId);
  }

  private async primaryView(organizationId: string): Promise<Bitrix24PrimaryProviderView> {
    const [primary, rows] = await Promise.all([
      primaryProviderOf(this.prisma, organizationId),
      this.prisma.integrationConnection.findMany({
        where: { organizationId, provider: { in: ['AMOCRM', 'BITRIX24'] } },
        select: { provider: true, status: true },
      }),
    ]);
    const labels: Record<string, string> = BITRIX24_STATUS_LABELS;
    return {
      organizationId,
      primaryProvider: primary,
      primaryProviderLabel: PRIMARY_CRM_PROVIDER_LABELS[primary],
      providers: (['BITRIX24', 'AMOCRM'] as const).map((provider) => {
        const status = rows.find((r) => r.provider === provider)?.status ?? 'NOT_CONNECTED';
        return { provider, status, statusLabel: labels[status] ?? status };
      }),
    };
  }

  /** Явная смена основного CRM-провайдера: запись в аудит и журнал, прежние события не перезаписываются. */
  async setPrimary(
    ctx: AccessContext,
    user: RequestUser,
    dto: Bitrix24PrimaryProviderDto,
    client: ClientInfo,
  ): Promise<Bitrix24PrimaryProviderView> {
    const organizationId = dto.organizationId;
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`primary-crm:${organizationId}`}))`;
      const before = await primaryProviderOf(tx, organizationId);
      if (before === dto.provider) return;
      await tx.organizationIntegrationSettings.upsert({
        where: { organizationId },
        create: { organizationId, primaryCrmProvider: dto.provider, updatedById: user.id },
        update: { primaryCrmProvider: dto.provider, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.crm.primary_changed',
          entityType: 'Organization',
          entityId: organizationId,
          organizationId,
          before: { primaryCrmProvider: before },
          after: { primaryCrmProvider: dto.provider },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider: dto.provider === 'NONE' ? null : dto.provider,
        action: 'BITRIX24_PRIMARY_CHANGED',
        status: `${before}->${dto.provider}`,
        actorId: user.id,
      });
    });
    return this.primaryView(organizationId);
  }

  // ---------------------------------------------------------------------------------------------
  // Пробный прогон соответствия (без записи)
  // ---------------------------------------------------------------------------------------------

  /**
   * Применяет соответствие полей к образцу ответа Битрикс24 и показывает, что произошло бы: создание, связывание
   * или отказ с причиной. Ничего не записывает (ни карточек, ни связей, ни журнала). Полезно до получения тестового
   * аккаунта: образец можно взять из ответа `crm.lead.get`.
   */
  async dryRun(ctx: AccessContext, dto: Bitrix24DryRunDto): Promise<Bitrix24DryRunResult> {
    const organizationId = dto.organizationId;
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    const saved = readSettings((await this.find(organizationId))?.settings);
    const settings = mergeSettings(saved, dto.settings);
    const rejected = (reason: string, reasonCode: string): Bitrix24DryRunResult => ({
      verdict: 'REJECTED',
      reason,
      reasonCode,
      card: null,
      matchedBy: null,
      matchedChildId: null,
      written: false,
    });
    const structural = structuralIssues(settings);
    if (structural.length > 0) return rejected(structural[0] as string, 'INVALID_SETTINGS');

    const mapped = mapEntity(
      {
        entityType: dto.entityType,
        id: dto.entityId ?? '0',
        fields: dto.sample.fields,
        contact: dto.sample.contact ?? null,
      },
      settings,
    );
    if (!mapped.ok) return rejected(mapped.reason, mapped.code);
    const card = mapped.card;
    const branch = await this.prisma.branch.findFirst({
      where: { id: card.branchId, organizationId },
      select: { id: true },
    });
    if (!branch) return rejected('Филиал из соответствия не найден в организации', 'NO_BRANCH');

    const match = await this.dedup.find(organizationId, dto.entityType, dto.entityId ?? null, card);
    const invalid = await validateCreateDto(buildCreateDto(card, match.existingParentId));
    if (invalid.length > 0)
      return rejected(`Недопустимые данные в полях: ${invalid.join(', ')}`, 'INVALID_FIELDS');

    const view = {
      child: {
        lastName: card.child.lastName,
        firstName: card.child.firstName,
        middleName: card.child.middleName,
        birthDate: card.child.birthDate,
        hasIin: !!card.child.iin,
        comment: card.child.comment,
      },
      parent: card.parent,
      branchId: card.branchId,
      status: card.status,
    };
    const { decision } = match;
    // Совпадение по ИИН раскрывает, что у кого-то в базе этот ИИН есть: без children.iin.read — только вердикт.
    const matchVisible =
      decision.action === 'CREATE' ||
      decision.via !== 'IIN' ||
      ctx.canAccess(P.CHILDREN_IIN_READ, { organizationId });
    const matchOf = (d: { via: Bitrix24DryRunResult['matchedBy']; childId: string }) =>
      matchVisible
        ? { matchedBy: d.via, matchedChildId: d.childId }
        : { matchedBy: null, matchedChildId: null };
    if (decision.action !== 'CREATE' && match.matchedStatus === 'ARCHIVED')
      return rejected('Найдена карточка в архиве — восстановите её вручную', 'ARCHIVED_MATCH');
    const base = { card: view, written: false as const, reason: null, reasonCode: null };
    switch (decision.action) {
      case 'CREATE':
        return { ...base, verdict: 'WOULD_CREATE', matchedBy: null, matchedChildId: null };
      case 'UPDATE':
        return {
          ...base,
          verdict: 'WOULD_UPDATE',
          ...matchOf(decision),
        };
      case 'LINK':
        return {
          ...base,
          verdict: 'WOULD_LINK',
          ...matchOf(decision),
        };
      case 'REVIEW':
        return {
          ...base,
          verdict: 'NEEDS_REVIEW',
          reason:
            'Возможный дубль: ребёнок с такими ФИО и датой рождения уже есть (другой родитель)',
          reasonCode: 'POSSIBLE_DUPLICATE',
          ...matchOf(decision),
        };
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Журнал
  // ---------------------------------------------------------------------------------------------

  async journal(
    ctx: AccessContext,
    q: Bitrix24JournalQueryDto,
  ): Promise<Paginated<Bitrix24JournalEntryView>> {
    if (!ctx.canAccess(P.INTEGRATIONS_CRM_LOG_READ, { organizationId: q.organizationId }))
      throw AppException.forbidden();
    const where: Prisma.IntegrationLogWhereInput = {
      organizationId: q.organizationId,
      provider: 'BITRIX24',
      ...(q.action ? { action: q.action } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.inboundEventId ? { inboundEventId: q.inboundEventId } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.integrationLog.count({ where }),
      this.prisma.integrationLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const labels: Record<string, string> = BITRIX24_JOURNAL_ACTIONS;
    return {
      items: rows.map((l) => ({
        id: l.id,
        organizationId: l.organizationId,
        action: l.action,
        actionLabel: labels[l.action] ?? l.action,
        kind: l.kind,
        externalId: l.externalId,
        status: l.status,
        error: l.error,
        inboundEventId: l.inboundEventId,
        actorId: l.actorId,
        createdAt: l.createdAt.toISOString(),
      })),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }
}
