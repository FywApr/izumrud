import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import type { IntegrationConnection } from '../../../generated/prisma/client.js';
import { AmoCrmAdapter, isValidAmoCrmBaseUrl } from './amocrm.adapter.js';
import type { CrmAdapter } from './crm-adapter.js';
import { NotConnectedCrmAdapter } from './not-connected.adapter.js';
import { SecretBoxService } from './secret-box.service.js';

export interface AmoCrmCredentials {
  accessToken: string;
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
 * Выбор адаптера для организации (ТЗ 2.4.4: сейчас только AmoCRM; BITRIX24 — слот без реализации).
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

  async forOrganization(organizationId: string): Promise<CrmAdapter> {
    const connection = await this.prisma.integrationConnection.findUnique({
      where: { organizationId_provider: { organizationId, provider: 'AMOCRM' } },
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
}
