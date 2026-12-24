import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  REGISTRY_PROVIDER_CATALOG,
  REGISTRY_STATUS_LABELS,
  type Paginated,
  type RegistryCheckResult,
  type RegistryEntryView,
  type RegistryLogRow,
  type RegistryProvider,
  type RegistryProviderInfo,
  type RegistryStatus,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma, type IntegrationConnection } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { StorageProvidersService } from '../../storage/providers/storage-providers.service.js';
import { Bitrix24SettingsService } from '../bitrix24/bitrix24-settings.service.js';
import { CrmConnectionsService } from '../crm/crm-connections.service.js';
import { CrmOutboxService } from '../crm/crm-outbox.service.js';
import { redactSecrets } from '../crm/crm-adapter.js';
import { SecretBoxService } from '../crm/secret-box.service.js';
import {
  REGISTRY_KEY_PATTERN,
  SECRET_LIKE_KEY,
  UnavailableProviderAdapter,
  type ProviderAdapterContract,
  type ProviderCheck,
} from './provider-adapter.js';
import type { RegistryLogQueryDto, RegistryUpdateDto } from './registry.dto.js';

const P = PERMISSIONS;
const MAX_SETTINGS = 20;
const MAX_SECRETS = 10;

const info = (code: RegistryProvider): RegistryProviderInfo =>
  REGISTRY_PROVIDER_CATALOG.find((p) => p.code === code) as RegistryProviderInfo;

export function secretContext(organizationId: string, provider: string): string {
  return `${organizationId}:${provider}`;
}

/** Статус реестра из состояния подключения; CONNECTED в CRM = ACTIVE в реестре. */
export function registryStatusOf(c: Pick<IntegrationConnection, 'status'> | null): RegistryStatus {
  const s = c?.status ?? 'NOT_CONNECTED';
  return s === 'CONNECTED' ? 'ACTIVE' : s;
}

/**
 * Единый реестр интеграций организации (ТЗ 2.5.15; ADR-074): поверх существующей таблицы
 * `integration_connections` и журнала `integration_log`, без второго фреймворка. AmoCRM настраивается своим
 * разделом (`/integrations/crm`), реестр показывает его статус и очередь. Остальные провайдеры — настройки
 * и секреты хранятся (шифрование `SecretBoxService`), но без адаптера «проверка» честно возвращает NOT_AVAILABLE.
 */
@Injectable()
export class RegistryService {
  /** Подставляется в тестах: настоящие адаптеры Kaspi/Halyk/Drive появятся только с документацией (Q-INT-03). */
  adapterFor(provider: RegistryProvider): ProviderAdapterContract {
    if (provider === 'GOOGLE_DRIVE')
      return {
        provider,
        checkConnection: async (): Promise<ProviderCheck> => {
          const h = await this.storageProviders.get('GOOGLE_DRIVE').health();
          return h.state === 'OK' ? { state: 'OK', message: 'Хранилище доступно' } : h;
        },
      };
    return new UnavailableProviderAdapter(provider);
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly secrets: SecretBoxService,
    private readonly crm: CrmConnectionsService,
    private readonly bitrix24: Bitrix24SettingsService,
    private readonly outbox: CrmOutboxService,
    private readonly storageProviders: StorageProvidersService,
  ) {}

  private async assertOrg(
    ctx: AccessContext,
    organizationId: string,
    permission: typeof P.INTEGRATIONS_REGISTRY_READ | typeof P.INTEGRATIONS_REGISTRY_MANAGE,
  ) {
    // Нет права в области организации — 404, существование организации не раскрывается.
    if (!ctx.canAccess(permission, { organizationId }))
      throw ctx.has(permission)
        ? AppException.notFound('Организация не найдена')
        : AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
  }

  private decryptSecrets(c: IntegrationConnection | null): Record<string, string> {
    if (!c?.credentialsEncrypted || c.credentialsKeyVersion === null) return {};
    try {
      const parsed: unknown = JSON.parse(
        this.secrets.decrypt(
          c.credentialsEncrypted,
          c.credentialsKeyVersion,
          secretContext(c.organizationId, c.provider),
        ),
      );
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  private view(
    organizationId: string,
    provider: RegistryProvider,
    c: IntegrationConnection | null,
    extra: { queue: RegistryEntryView['queue']; apiClients?: { active: number; used: boolean } },
  ): RegistryEntryView {
    const meta = info(provider);
    let status = registryStatusOf(c);
    if (provider === 'FRANCHISE_API') {
      // Вычисляемая запись: статус определяют выпущенные ключи.
      const a = extra.apiClients ?? { active: 0, used: false };
      status = a.active === 0 ? 'NOT_CONNECTED' : a.used ? 'ACTIVE' : 'CONFIGURED';
    }
    const settings: RegistryEntryView['settings'] = {};
    for (const [k, v] of Object.entries((c?.settings ?? {}) as Record<string, unknown>))
      if (['string', 'number', 'boolean'].includes(typeof v))
        settings[k] = v as string | number | boolean;
    const secrets =
      provider === 'AMOCRM' || provider === 'BITRIX24' || provider === 'FRANCHISE_API'
        ? c?.credentialsEncrypted
          ? [
              {
                key: provider === 'BITRIX24' ? 'restWebhookUrl' : 'accessToken',
                set: true as const,
                masked: '********' as const,
              },
            ]
          : []
        : Object.keys(this.decryptSecrets(c)).map((key) => ({
            key,
            set: true as const,
            masked: '********' as const,
          }));
    return {
      organizationId,
      provider,
      kind: meta.kind,
      label: meta.label,
      status,
      statusLabel: REGISTRY_STATUS_LABELS[status],
      adapterImplemented: meta.adapterImplemented,
      unavailableReason: meta.unavailableReason,
      configurePath: meta.configurePath,
      baseUrl: c?.baseUrl ?? null,
      settings,
      secrets,
      lastCheckedAt: c?.lastCheckedAt?.toISOString() ?? null,
      lastSuccessAt: c?.lastSuccessAt?.toISOString() ?? null,
      lastErrorAt: c?.lastErrorAt?.toISOString() ?? null,
      lastError: c?.lastError ?? null,
      queue: extra.queue,
    };
  }

  async list(ctx: AccessContext, organizationId: string): Promise<RegistryEntryView[]> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_REGISTRY_READ);
    const [rows, counts, clients] = await Promise.all([
      this.prisma.integrationConnection.findMany({ where: { organizationId } }),
      this.prisma.integrationOutboxEvent.groupBy({
        by: ['status'],
        where: { organizationId },
        _count: { _all: true },
      }),
      this.prisma.apiClient.findMany({
        where: {
          organizationId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: { lastUsedAt: true },
      }),
    ]);
    const n = (...s: string[]) =>
      counts.filter((c) => s.includes(c.status)).reduce((a, c) => a + c._count._all, 0);
    const queue = {
      pending: n('PENDING', 'PROCESSING'),
      failedRetry: n('FAILED_RETRY'),
      dead: n('FAILED'),
    };
    return REGISTRY_PROVIDER_CATALOG.map((p) =>
      this.view(organizationId, p.code, rows.find((r) => r.provider === p.code) ?? null, {
        queue: p.code === 'AMOCRM' ? queue : null,
        apiClients: { active: clients.length, used: clients.some((c) => !!c.lastUsedAt) },
      }),
    );
  }

  private normalizeMap(
    raw: Record<string, unknown>,
    kind: 'settings' | 'secrets',
  ): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    const entries = Object.entries(raw);
    if (entries.length > (kind === 'settings' ? MAX_SETTINGS : MAX_SECRETS))
      throw AppException.badRequest('Слишком много полей');
    for (const [k, v] of entries) {
      if (!REGISTRY_KEY_PATTERN.test(k))
        throw AppException.badRequest(`Недопустимое имя поля «${k.slice(0, 40)}»`);
      if (kind === 'settings') {
        if (SECRET_LIKE_KEY.test(k))
          throw AppException.badRequest(
            `Поле «${k}» похоже на секрет: передайте его в secrets (шифруется, не возвращается)`,
          );
        if (typeof v === 'string' ? v.length > 500 : !['number', 'boolean'].includes(typeof v))
          throw AppException.badRequest(
            `Значение «${k}» должно быть строкой до 500 символов, числом или логическим`,
          );
      } else if (typeof v !== 'string' || v.length < 1 || v.length > 4000)
        throw AppException.badRequest(`Секрет «${k}» должен быть строкой 1–4000 символов`);
      out[k] = v as string | number | boolean;
    }
    return out;
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    provider: RegistryProvider,
    dto: RegistryUpdateDto,
    client: ClientInfo,
  ): Promise<RegistryEntryView> {
    const organizationId = dto.organizationId;
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_REGISTRY_MANAGE);
    const meta = info(provider);
    if (meta.configurePath)
      throw AppException.conflict(
        `Провайдер «${meta.label}» настраивается в своём разделе: ${meta.configurePath}`,
      );
    if (dto.baseUrl) {
      let ok: boolean;
      try {
        const u = new URL(dto.baseUrl);
        ok = u.protocol === 'https:' && !u.username && !u.password;
      } catch {
        ok = false;
      }
      if (!ok) throw AppException.badRequest('Адрес должен быть https-ссылкой без логина и пароля');
    }
    const settings = dto.settings ? this.normalizeMap(dto.settings, 'settings') : undefined;
    const newSecrets = dto.secrets ? this.normalizeMap(dto.secrets, 'secrets') : undefined;
    const clearKeys = (dto.clearSecretKeys ?? []).filter((k) => typeof k === 'string');
    if (newSecrets && Object.keys(newSecrets).length > 0 && !this.secrets.available)
      throw AppException.conflict(
        'На сервере не задан ключ шифрования (INTEGRATION_SECRET_KEY) — секреты не сохранены',
      );

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`integration-connection:${organizationId}:${provider}`}))`;
      const current = await tx.integrationConnection.findUnique({
        where: { organizationId_provider: { organizationId, provider } },
      });
      const merged = this.decryptSecrets(current);
      const baseUrlChanged =
        dto.baseUrl !== undefined && dto.baseUrl !== (current?.baseUrl ?? null);
      // Смена адреса: прежние секреты не должны уйти на новый хост — сбрасываем, если новые не заданы.
      const wipe = baseUrlChanged && !(newSecrets && Object.keys(newSecrets).length);
      const next: Record<string, string> = wipe ? {} : { ...merged };
      for (const k of clearKeys) delete next[k];
      for (const [k, v] of Object.entries(newSecrets ?? {})) next[k] = String(v);
      const hasSecrets = Object.keys(next).length > 0;
      const data: Prisma.IntegrationConnectionUncheckedUpdateInput = { updatedById: user.id };
      if (dto.baseUrl !== undefined) data.baseUrl = dto.baseUrl;
      if (settings) data.settings = settings as Prisma.InputJsonValue;
      if (hasSecrets) {
        const enc = this.secrets.encrypt(
          JSON.stringify(next),
          secretContext(organizationId, provider),
        );
        data.credentialsEncrypted = enc.ciphertext;
        data.credentialsKeyVersion = enc.keyVersion;
      } else {
        data.credentialsEncrypted = null;
        data.credentialsKeyVersion = null;
      }
      const baseUrl = dto.baseUrl !== undefined ? dto.baseUrl : (current?.baseUrl ?? null);
      const mergedSettings = settings ?? ((current?.settings ?? {}) as Record<string, unknown>);
      const disabled =
        dto.enabled === false || (dto.enabled === undefined && current?.status === 'DISABLED');
      let status: IntegrationConnection['status'];
      if (disabled) status = 'DISABLED';
      else if (!hasSecrets && !baseUrl && Object.keys(mergedSettings).length === 0)
        status = 'NOT_CONNECTED';
      else status = 'CONFIGURED';
      data.status = status;
      const saved = current
        ? await tx.integrationConnection.update({ where: { id: current.id }, data })
        : await tx.integrationConnection.create({
            data: {
              ...(data as Prisma.IntegrationConnectionUncheckedCreateInput),
              organizationId,
              provider,
              createdById: user.id,
            },
          });
      // В аудит — только факты, без значений настроек и секретов.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.registry.updated',
          entityType: 'IntegrationConnection',
          entityId: saved.id,
          organizationId,
          data: {
            provider,
            baseUrlChanged,
            settingsKeys: settings ? Object.keys(settings) : undefined,
            secretKeysSet: Object.keys(newSecrets ?? {}),
            secretKeysCleared: clearKeys,
            secretsWiped: wipe && !!current?.credentialsEncrypted,
            fromStatus: current?.status ?? null,
            toStatus: status,
          },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider,
        action: 'CONNECTION_UPDATED',
        status,
        actorId: user.id,
      });
      return saved;
    });
    return this.view(organizationId, provider, row, { queue: null });
  }

  /** Проверка соединения: реальный вызов адаптера либо NOT_AVAILABLE (никакой имитации успеха). */
  async check(
    ctx: AccessContext,
    user: RequestUser,
    provider: RegistryProvider,
    organizationId: string,
    client: ClientInfo,
  ): Promise<RegistryCheckResult> {
    await this.assertOrg(ctx, organizationId, P.INTEGRATIONS_REGISTRY_MANAGE);
    const now = new Date();
    if (provider === 'AMOCRM') {
      const r = await this.crm.checkAuthorized(user, organizationId, client);
      const status: RegistryStatus = r.status === 'CONNECTED' ? 'ACTIVE' : r.status;
      return {
        provider,
        state: r.ok ? 'OK' : r.status === 'NOT_CONNECTED' ? 'NOT_AVAILABLE' : 'ERROR',
        status,
        message: r.error ?? 'Соединение установлено',
        checkedAt: r.checkedAt,
      };
    }
    if (provider === 'BITRIX24') {
      const r = await this.bitrix24.checkAuthorized(user, organizationId, client);
      return {
        provider,
        state: r.ok ? 'OK' : r.status === 'NOT_CONNECTED' ? 'NOT_AVAILABLE' : 'ERROR',
        status: r.status === 'CONNECTED' ? 'ACTIVE' : r.status,
        message: r.error ?? 'REST-доступ подтверждён',
        checkedAt: r.checkedAt,
      };
    }
    if (provider === 'FRANCHISE_API')
      return {
        provider,
        state: 'NOT_AVAILABLE',
        status: (await this.list(ctx, organizationId)).find((e) => e.provider === provider)!.status,
        message: 'Входящий API: проверять нечего; состояние определяют выпущенные ключи',
        checkedAt: now.toISOString(),
      };
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider } },
    });
    const adapter = this.adapterFor(provider);
    let outcome: ProviderCheck;
    try {
      outcome = await adapter.checkConnection(
        this.decryptSecrets(connection),
        connection?.baseUrl ?? null,
      );
    } catch (error) {
      outcome = {
        state: 'ERROR',
        message: redactSecrets(error instanceof Error ? error.message : 'Ошибка').slice(0, 500),
      };
    }
    let status = registryStatusOf(connection);
    if (connection && connection.status !== 'DISABLED') {
      if (outcome.state === 'OK') status = 'ACTIVE';
      else if (outcome.state === 'ERROR') status = 'ERROR';
    }
    await this.prisma.$transaction(async (tx) => {
      if (connection)
        await tx.integrationConnection.update({
          where: { id: connection.id },
          data: {
            lastCheckedAt: now,
            ...(outcome.state === 'OK'
              ? { status: 'CONNECTED', lastSuccessAt: now }
              : outcome.state === 'ERROR' && connection.status !== 'DISABLED'
                ? { status: 'ERROR', lastErrorAt: now, lastError: outcome.message.slice(0, 1000) }
                : {}),
          },
        });
      await this.outbox.log(tx, {
        organizationId,
        provider,
        action: 'CONNECTION_CHECK',
        status: outcome.state,
        error: outcome.state === 'OK' ? null : outcome.message,
        actorId: user.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.registry.checked',
          entityType: 'IntegrationConnection',
          entityId: connection?.id ?? null,
          organizationId,
          data: { provider, state: outcome.state },
          client,
        },
        tx,
      );
    });
    return {
      provider,
      state: outcome.state,
      status,
      message: outcome.message,
      checkedAt: now.toISOString(),
    };
  }

  /** История синхронизации: тот же журнал `integration_log`, в области права реестра. */
  async log(ctx: AccessContext, q: RegistryLogQueryDto): Promise<Paginated<RegistryLogRow>> {
    const f = ctx.scopeFilter(P.INTEGRATIONS_REGISTRY_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    const orgs = f.kind === 'all' ? null : f.organizationIds;
    if (orgs && q.organizationId && !orgs.includes(q.organizationId))
      throw AppException.notFound('Организация не найдена');
    const where: Prisma.IntegrationLogWhereInput = {
      ...(orgs ? { organizationId: { in: orgs } } : {}),
      ...(q.organizationId ? { organizationId: q.organizationId } : {}),
      ...(q.provider ? { provider: q.provider } : {}),
      ...(q.status ? { status: q.status } : {}),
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
    return {
      items: rows.map((l) => ({
        id: l.id,
        organizationId: l.organizationId,
        provider: l.provider,
        action: l.action,
        kind: l.kind,
        status: l.status,
        error: l.error,
        externalId: l.externalId,
        outboxEventId: l.outboxEventId,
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
