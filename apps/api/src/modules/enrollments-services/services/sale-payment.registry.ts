import { Injectable } from '@nestjs/common';
import type { AwaitingStatus, SalePaymentInput, SalePaymentResult } from '@izumrud/shared';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import type { AccessContext } from '../../access-control/access-context.js';

/** Состояние оплаты услуги, вычисленное из журнала (ADR-087): не хранится. */
export interface ServicePaymentState {
  unpaid: boolean;
  payableAmount: string | null;
  awaitingStatus: AwaitingStatus | null;
}

/**
 * Точка расширения «оплата последним шагом» (Доработки 17.12.2026, А1/П2). Модуль «Финансы»
 * регистрирует обработчик; «Зачисление» и «Расписание» вызывают его после сохранения услуги/записи
 * (модуль «Финансы» зависит от них, обратная зависимость недопустима).
 */
export interface SalePaymentHandler {
  /**
   * Проверка блока оплаты до сохранения услуги/записи: сумма, способ, номер чека/перевода, право
   * на оплату в области. Ошибка — 400/403, услуга не создаётся.
   */
  preflight(
    ctx: AccessContext,
    input: { childId: string; branchId: string; payment: SalePaymentInput },
  ): Promise<void>;
  /** Начисление первого месяца (идемпотентно, если применимо) и оплата с собственным ключом повтора. */
  payForService(
    ctx: AccessContext,
    user: RequestUser,
    input: { serviceId: string; payment: SalePaymentInput },
    client: ClientInfo,
  ): Promise<SalePaymentResult>;
  /** Оплата начисления платного пробного. */
  payForTrial(
    ctx: AccessContext,
    user: RequestUser,
    input: { bookingId: string; payment: SalePaymentInput },
    client: ClientInfo,
  ): Promise<SalePaymentResult>;
  /** Результат уже проведённой оплаты услуги/записи (повтор формы без блока оплаты). */
  existingResult(
    ctx: AccessContext,
    input: { serviceId?: string; bookingId?: string },
  ): Promise<SalePaymentResult>;
  /** «Без оплаты» по услугам; пустая карта — нет права `finance.read` в области услуги. */
  serviceStates(
    ctx: AccessContext,
    serviceIds: readonly string[],
  ): Promise<Map<string, ServicePaymentState>>;
}

@Injectable()
export class SalePaymentRegistry {
  private h: SalePaymentHandler | null = null;
  register(h: SalePaymentHandler) {
    this.h = h;
  }
  get handler() {
    return this.h;
  }
}

export const NOT_PAID_RESULT: SalePaymentResult = {
  status: 'NOT_PAID',
  message: 'Оплата не принималась: услуга сохранена без оплаты',
  paymentId: null,
  paymentNumber: null,
  allocated: null,
  toBalance: null,
  chargeId: null,
  warnings: [],
};
