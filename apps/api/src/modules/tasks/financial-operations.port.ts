import { Injectable } from '@nestjs/common';
import type { FinancialOperationLink } from '@izumrud/shared';

/**
 * Контракт интеграции с модулем «Финансы» (ТЗ 2.1.29): выполнение финансового запроса требует
 * ссылки на реально проведённую операцию. Модуль «Финансы» реализует этот порт; пока его нет,
 * подключён адаптер NOT_CONNECTED — выполнение финансовых запросов недоступно, фиктивные
 * операции не создаются.
 */
export abstract class FinancialOperationsPort {
  abstract readonly connected: boolean;
  /** Найти проведённую операцию по идентификатору; null — не найдена. */
  abstract findOperation(operationId: string): Promise<FinancialOperationLink | null>;
}

@Injectable()
export class FinanceNotConnectedAdapter extends FinancialOperationsPort {
  readonly connected = false;
  async findOperation(): Promise<FinancialOperationLink | null> {
    return null;
  }
}
