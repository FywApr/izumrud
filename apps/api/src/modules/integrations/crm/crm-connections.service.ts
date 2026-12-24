import { Injectable } from '@nestjs/common';
import {
  CRM_CONNECTION_STATUS_LABELS,
  PERMISSIONS,
  type CrmCheckResult,
  type CrmConnectionStatus,
  type CrmConnectionView,
  type CrmStatusView,
  type CrmWebhookSecretResult,
  type PermissionCode,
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
} from './crm-adapter.registry.js';
import { CrmOutboxService } from './crm-outbox.service.js';
import { toConnectionView, webhookPathOf } from './crm-views.js';
import type { UpdateCrmConnectionDto } from './crm.dto.js';
import { SecretBoxService } from './secret-box.service.js';
import { generateWebhookSecret, hashWebhookSecret } from './webhook-auth.js';

const P = PERMISSIONS;

/**
 * Подключение организации к CRM (ТЗ 2.4.4, 2.4.5): настройки, доступы (только запись), секрет
 * webhook, проверка соединения, индикатор. Область — уровень организации (сеть/организация).
 */
@Injectable()
export class CrmConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly registry: CrmAdapterRegistry,
    private readonly outbox: CrmOutboxService,
    private readonly secrets: SecretBoxService,
  ) {}

  private async assertOrganization(
    ctx: AccessContext,
    organizationId: string,
    permission: PermissionCode,
  ) {
    if (!ctx.canAccess(permission, { organizationId })) throw AppException.forbidden();
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) throw AppException.notFound('Организация не найдена');
  }

  private find(organizationId: string) {
    return this.prisma.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: 'AMOCRM' } },
    });
  }

  async get(ctx: AccessContext, organizationId: string): Promise<CrmConnectionView> {
    await this.assertOrganization(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    return toConnectionView(
      organizationId,
      await this.find(organizationId),
      this.secrets.available,
    );
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    dto: UpdateCrmConnectionDto,
    client: ClientInfo,
  ): Promise<CrmConnectionView> {
    const organizationId = dto.organizationId;
    await this.assertOrganization(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    if (dto.accessToken && dto.clearCredentials)
      throw AppException.badRequest('Нельзя одновременно задать и удалить доступы');
    if (dto.accessToken && !this.secrets.available)
      throw AppException.conflict(
        'На сервере не задан ключ шифрования доступов CRM (INTEGRATION_SECRET_KEY) — доступы не сохранены',
      );

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-connection:${organizationId}`}))`;
      const current = await tx.integrationConnection.findUnique({
        where: { organizationId_provider: { organizationId, provider: 'AMOCRM' } },
      });
      const data: Prisma.IntegrationConnectionUncheckedUpdateInput = { updatedById: user.id };
      let credentials = current?.credentialsEncrypted ?? null;
      if (dto.baseUrl !== undefined) data.baseUrl = dto.baseUrl;
      if (dto.accessToken) {
        const enc = this.secrets.encrypt(
          JSON.stringify({ accessToken: dto.accessToken }),
          credentialsContext(organizationId, 'AMOCRM'),
        );
        data.credentialsEncrypted = enc.ciphertext;
        data.credentialsKeyVersion = enc.keyVersion;
        credentials = enc.ciphertext;
      }
      // Смена адреса аккаунта CRM без нового токена: сохранённый токен не должен уйти на чужой хост
      // (security review L4) — доступы очищаются, их нужно ввести заново.
      const baseUrlChanged =
        dto.baseUrl !== undefined && dto.baseUrl !== (current?.baseUrl ?? null);
      const clearedByBaseUrl =
        baseUrlChanged && !dto.accessToken && !dto.clearCredentials && !!credentials;
      if (dto.clearCredentials || clearedByBaseUrl) {
        data.credentialsEncrypted = null;
        data.credentialsKeyVersion = null;
        credentials = null;
      }
      if (dto.taskDueHours !== undefined) {
        const settings = (current?.settings ?? {}) as Record<string, unknown>;
        data.settings = { ...settings, taskDueHours: dto.taskDueHours } as Prisma.InputJsonValue;
      }
      const baseUrl = dto.baseUrl ?? current?.baseUrl ?? null;
      const disabled =
        dto.enabled === false || (dto.enabled === undefined && current?.status === 'DISABLED');
      const credsChanged = !!dto.accessToken || !!dto.clearCredentials || dto.baseUrl !== undefined;
      let status: CrmConnectionStatus = current?.status ?? 'NOT_CONNECTED';
      if (disabled) status = 'DISABLED';
      else if (!credentials || !baseUrl) status = 'NOT_CONNECTED';
      else if (credsChanged || status === 'DISABLED' || status === 'NOT_CONNECTED')
        status = 'CONFIGURED';
      data.status = status;

      const saved = current
        ? await tx.integrationConnection.update({ where: { id: current.id }, data })
        : await tx.integrationConnection.create({
            data: {
              ...(data as Prisma.IntegrationConnectionUncheckedCreateInput),
              organizationId,
              provider: 'AMOCRM',
              createdById: user.id,
            },
          });
      // В аудит — только факты изменения, без значений секретов.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.crm.updated',
          entityType: 'IntegrationConnection',
          entityId: saved.id,
          organizationId,
          data: {
            provider: 'AMOCRM',
            baseUrlChanged,
            credentialsUpdated: !!dto.accessToken,
            credentialsCleared: !!dto.clearCredentials || clearedByBaseUrl,
            ...(clearedByBaseUrl ? { credentialsClearedReason: 'BASE_URL_CHANGED' } : {}),
            fromStatus: current?.status ?? null,
            toStatus: status,
          },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider: 'AMOCRM',
        action: 'CONNECTION_UPDATED',
        status,
        actorId: user.id,
      });
      return saved;
    });
    return toConnectionView(organizationId, row, this.secrets.available);
  }

  /** Проверка соединения. Без доступов — NOT_CONNECTED (CRM не вызывается). */
  async check(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmCheckResult> {
    await this.assertOrganization(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    return this.checkAuthorized(user, organizationId, client);
  }

  /** Проверка без проверки прав — вызывающий код (в т.ч. единый реестр, ADR-074) обязан проверить доступ сам. */
  async checkAuthorized(
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmCheckResult> {
    const connection = await this.find(organizationId);
    const adapter = this.registry.forConnection(connection);
    const outcome = await adapter.checkConnection();
    const now = new Date();
    let status: CrmConnectionStatus = connection?.status ?? 'NOT_CONNECTED';
    let error: string | null = null;
    if (outcome.outcome === 'SENT') status = 'CONNECTED';
    else if (outcome.outcome === 'NOT_CONNECTED') {
      error = outcome.message;
      if (status !== 'DISABLED') status = 'NOT_CONNECTED';
    } else {
      status = 'ERROR';
      error = outcome.error;
    }
    await this.prisma.$transaction(async (tx) => {
      if (connection)
        await tx.integrationConnection.update({
          where: { id: connection.id },
          data: {
            status,
            lastCheckedAt: now,
            ...(outcome.outcome === 'SENT' ? { lastSuccessAt: now } : {}),
            ...(status === 'ERROR' ? { lastErrorAt: now, lastError: error?.slice(0, 1000) } : {}),
          },
        });
      await this.outbox.log(tx, {
        organizationId,
        provider: 'AMOCRM',
        action: 'CONNECTION_CHECK',
        status: outcome.outcome === 'SENT' ? 'OK' : status,
        error,
        actorId: user.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.crm.checked',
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
      statusLabel: CRM_CONNECTION_STATUS_LABELS[status],
      ok: outcome.outcome === 'SENT',
      error,
      checkedAt: now.toISOString(),
    };
  }

  /** Выпуск нового секрета webhook. Секрет возвращается один раз; хранится только хэш. */
  async rotateWebhookSecret(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    client: ClientInfo,
  ): Promise<CrmWebhookSecretResult> {
    await this.assertOrganization(ctx, organizationId, P.INTEGRATIONS_CRM_CONFIGURE);
    const secret = generateWebhookSecret();
    const hash = hashWebhookSecret(secret);
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.integrationConnection.upsert({
        where: { organizationId_provider: { organizationId, provider: 'AMOCRM' } },
        create: {
          organizationId,
          provider: 'AMOCRM',
          webhookSecretHash: hash,
          createdById: user.id,
          updatedById: user.id,
        },
        update: { webhookSecretHash: hash, updatedById: user.id },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'integrations.crm.webhook_secret_rotated',
          entityType: 'IntegrationConnection',
          entityId: saved.id,
          organizationId,
          data: { provider: 'AMOCRM' },
          client,
        },
        tx,
      );
      await this.outbox.log(tx, {
        organizationId,
        provider: 'AMOCRM',
        action: 'WEBHOOK_SECRET_ROTATED',
        status: 'OK',
        actorId: user.id,
      });
      return saved;
    });
    return { secret, webhookPath: webhookPathOf(row.id) };
  }

  /**
   * Индикатор соединения (ТЗ 2.4.5). Доступен пользователям рабочего места (client_work.manage) и
   * настройщикам интеграции в пределах их области: организация целиком или филиал этой организации.
   */
  async status(ctx: AccessContext, organizationId: string): Promise<CrmStatusView> {
    const permissions: PermissionCode[] = [
      P.CLIENT_WORK_MANAGE,
      P.INTEGRATIONS_CRM_CONFIGURE,
      P.INTEGRATIONS_CRM_LOG_READ,
    ];
    let allowed = permissions.some((p) => ctx.canAccess(p, { organizationId }));
    if (!allowed) {
      const branchIds = new Set<string>();
      for (const p of permissions) {
        const f = ctx.scopeFilter(p);
        if (f.kind === 'scoped') f.branchIds.forEach((b) => branchIds.add(b));
      }
      if (branchIds.size > 0)
        allowed =
          (await this.prisma.branch.count({
            where: { id: { in: [...branchIds] }, organizationId },
          })) > 0;
    }
    if (!allowed) throw AppException.forbidden();
    // Б1: индикатор показывает основной CRM-провайдер организации (по умолчанию AMOCRM).
    const primary = await primaryProviderOf(this.prisma, organizationId);
    const provider = primary === 'BITRIX24' ? 'BITRIX24' : 'AMOCRM';
    const connection: IntegrationConnection | null =
      primary === 'NONE'
        ? null
        : await this.prisma.integrationConnection.findUnique({
            where: { organizationId_provider: { organizationId, provider } },
          });
    const status = connection?.status ?? 'NOT_CONNECTED';
    const [pendingCount, failedCount] = await Promise.all([
      this.prisma.integrationOutboxEvent.count({
        where: { organizationId, status: { in: ['PENDING', 'PROCESSING', 'FAILED_RETRY'] } },
      }),
      this.prisma.integrationOutboxEvent.count({ where: { organizationId, status: 'FAILED' } }),
    ]);
    return {
      organizationId,
      provider,
      primaryProvider: primary,
      status,
      statusLabel: CRM_CONNECTION_STATUS_LABELS[status],
      lastSuccessAt: connection?.lastSuccessAt?.toISOString() ?? null,
      pendingCount,
      failedCount,
    };
  }
}
