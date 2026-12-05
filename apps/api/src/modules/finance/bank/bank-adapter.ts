import type { BankIntegrationStatus, NormalizedBankOperation } from '@izumrud/shared';

/**
 * Порт банковского адаптера (ТЗ 2.2.20). Адаптер получает операции банка и приводит их к общим
 * полям (`NormalizedBankOperation`); сопоставление, проведение и разбор исключений — общие сервисы.
 * Ключи и доступы — только в конфигурации окружения (.env / секреты), не в коде и не в БД.
 */
export abstract class BankAdapter {
  abstract readonly code: string;
  abstract readonly name: string;
  /** Организация, для которой настроен адаптер. */
  abstract readonly organizationId: string;
  abstract fetch(since: Date): Promise<NormalizedBankOperation[]>;
}

export const BANK_ADAPTERS = Symbol('BANK_ADAPTERS');

/**
 * Интеграции, предусмотренные ТЗ, для которых заказчик ещё не передал API-документацию, доступы,
 * ключи и тестовое окружение (Q-FIN-07). Адаптеры не реализуются по догадкам.
 */
export const EXPECTED_BANK_INTEGRATIONS: readonly { code: string; name: string }[] = [
  { code: 'KASPI', name: 'Kaspi' },
  { code: 'HALYK', name: 'Halyk' },
];

export function bankStatus(adapters: readonly BankAdapter[]): BankIntegrationStatus {
  const connected = new Set(adapters.map((a) => a.code));
  return {
    adapters: EXPECTED_BANK_INTEGRATIONS.map((b) => ({
      code: b.code,
      name: b.name,
      status: connected.has(b.code) ? 'CONNECTED' : 'AWAITING_ACCESS',
    })),
    message: connected.size
      ? 'Подключены адаптеры: ' + [...connected].join(', ')
      : 'Интеграция ожидает доступов: нужны API-документация, ключи и тестовое окружение банка (Q-FIN-07). Автоматических банковских операций нет.',
  };
}
