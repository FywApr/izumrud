import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import type { IntegrationConnection, Prisma } from '../../../generated/prisma/client.js';
import { Bitrix24Adapter, isValidBitrix24RestUrl } from '../bitrix24/bitrix24.adapter.js';
import { AmoCrmAdapter, isValidAmoCrmBaseUrl } from './amocrm.adapter.js';
import type { CrmAdapter } from './crm-adapter.js';
import { NotConnectedCrmAdapter } from './not-connected.adapter.js';
import { SecretBoxService } from './secret-box.service.js';

export interface AmoCrmCredentials {
  accessToken: string;
}

export interface Bitrix24Credentials {
  restWebhookUrl: string;
}

type Db = Prisma.TransactionClient | PrismaService;

export type PrimaryProvider = 'AMOCRM' | 'BITRIX24' | 'NONE';

/**
 * Основной CRM-провайдер организации (Б1). Нет записи — AMOCRM: поведение до внедрения Битрикс24 не меняется.
 */
export async function primaryProviderOf(db: Db, organizationId: string): Promise<PrimaryProvider> {
  const row = await db.organizationIntegrationSettings.findUnique({
    where: { organizationId },
    select: { primaryCrmProvider: true },
  });
  return row?.primaryCrmProvider ?? 'AMOCRM';
}

/** То же для набора организаций (мост учёта → outbox). */
export async function primaryProvidersOf(
  db: Db,
  organizationIds: string[],
): Promise<Map<string, PrimaryProvider>> {
  const rows = await db.organizationIntegrationSettings.findMany({
    where: { organizationId: { in: organizationIds } },
    select: { organizationId: true, primaryCrmProvider: true },
  });
  const map = new Map<string, PrimaryProvider>(organizationIds.map((id) => [id, 'AMOCRM']));
  for (const r of rows) map.set(r.organizationId, r.primaryCrmProvider);
  return map;
}

export function credentialsContext(organizationId: string, provider: string): string {
  return `${organizationId}:${provider}`;
}

/** Подключение пригодно для отправки: доступы заданы и не отключено пользователем. */
export function isConnectionUsable(
  c: Pick<IntegrationConnection, 'status' | 'credentialsEncrypted' | 'baseUrl'> | null,
): boolean {
  return !!c && c.status !== 'DISABLED' && !!c.credentialsEncrypted && !!c.baseUrl;
}

/**
 * Выбор адаптера для организации по основному CRM-провайдеру (Б1: AMOCRM | BITRIX24 | NONE; по умолчанию AMOCRM).
 * Реальный адаптер создаётся только при заданных доступах; иначе — NotConnectedCrmAdapter.
 * Метод `create` переопределяется в интеграционных тестах (подставной адаптер) — сеть не нужна.
 */
@Injectable()
export class CrmAdapterRegistry {
  private readonly logger = new Logger(CrmAdapterRegistry.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretBoxService,
  ) {}

  /** Адаптер основного CRM-провайдера организации (Б1). NONE — «основной CRM не выбран». */
  async forOrganization(organizationId: string): Promise<CrmAdapter> {
    const primary = await primaryProviderOf(this.prisma, organizationId);
    if (primary === 'NONE') return new NotConnectedCrmAdapter('Основной CRM-провайдер не выбран');
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: primary } },
    });
    return this.forConnection(connection);
  }

  forConnection(connection: IntegrationConnection | null): CrmAdapter {
    if (connection?.status === 'DISABLED')
      return new NotConnectedCrmAdapter('Интеграция отключена');
    if (!connection || !isConnectionUsable(connection)) return new NotConnectedCrmAdapter();
    try {
      return this.create(connection);
    } catch (error) {
      // Причина — без секретов (ключ не задан / шифротекст повреждён / неверный адрес).
      this.logger.warn(
        { organizationId: connection.organizationId, reason: (error as Error).message },
        'Адаптер CRM не создан',
      );
      return new NotConnectedCrmAdapter('Интеграция не подключена: доступы недействительны');
    }
  }

  /** Создание реального адаптера. Бросает, если доступы нельзя расшифровать. */
  create(connection: IntegrationConnection): CrmAdapter {
    if (connection.provider === 'BITRIX24') return this.createBitrix24(connection);
    if (connection.provider !== 'AMOCRM') throw new Error('Адаптер провайдера не реализован');
    if (!connection.baseUrl || !isValidAmoCrmBaseUrl(connection.baseUrl))
      throw new Error('Некорректный адрес аккаунта');
    if (!connection.credentialsEncrypted || connection.credentialsKeyVersion === null)
      throw new Error('Доступы не заданы');
    const creds = JSON.parse(
      this.secrets.decrypt(
        connection.credentialsEncrypted,
        connection.credentialsKeyVersion,
        credentialsContext(connection.organizationId, connection.provider),
      ),
    ) as AmoCrmCredentials;
    const settings = (connection.settings ?? {}) as { taskDueHours?: unknown };
    return new AmoCrmAdapter({
      baseUrl: connection.baseUrl,
      accessToken: creds.accessToken,
      ...(typeof settings.taskDueHours === 'number' ? { taskDueHours: settings.taskDueHours } : {}),
    });
  }

  private createBitrix24(connection: IntegrationConnection): CrmAdapter {
    if (!connection.credentialsEncrypted || connection.credentialsKeyVersion === null)
      throw new Error('Доступы не заданы');
    const creds = JSON.parse(
      this.secrets.decrypt(
        connection.credentialsEncrypted,
        connection.credentialsKeyVersion,
        credentialsContext(connection.organizationId, connection.provider),
      ),
    ) as Bitrix24Credentials;
    if (!creds.restWebhookUrl || !isValidBitrix24RestUrl(creds.restWebhookUrl))
      throw new Error('Некорректный адрес REST-вебхука');
    return new Bitrix24Adapter({ restUrl: creds.restWebhookUrl });
  }
}
