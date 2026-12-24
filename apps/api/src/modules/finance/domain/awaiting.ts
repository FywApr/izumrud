import type { AwaitingStatus } from '@izumrud/shared';
import { ZERO, type Decimal } from './money.js';

/** Минимальное состояние начисления для определения «Без оплаты» (подмножество `ChargeState`). */
export interface AwaitingCharge {
  id: string;
  accrualDate: string;
  period: string;
  net: Decimal;
  paid: Decimal;
  remaining: Decimal;
}

export interface AwaitingState {
  status: AwaitingStatus | null;
  /** Остаток к оплате по всем начислениям услуги. */
  payable: Decimal;
  /** Неоплаченные начисления (для оплаты из строки). */
  openChargeIds: string[];
  /** Дата первого начисления. */
  since: string | null;
}

/**
 * «Без оплаты» / «Ожидают оплаты» (ADR-087, Ф4) — вычисляется из начислений услуги, не хранится.
 * Услуга ожидает оплаты, если первое начисление не оплачено (есть остаток): UNPAID — по начислениям
 * услуги нет ни одного распределения оплаты, PARTIAL — оплачено частично. Если первое начисление
 * оплачено, а позже образовался долг — это «Должники» (ТЗ 2.2.13), не «Ожидают оплаты».
 * Начисления упорядочены по периоду и дате формирования (как `FinanceCore.chargeStates`).
 */
export function awaitingState(charges: readonly AwaitingCharge[]): AwaitingState {
  const sorted = [...charges].sort(
    (a, b) => a.period.localeCompare(b.period) || a.accrualDate.localeCompare(b.accrualDate),
  );
  const first = sorted[0];
  if (!first) return { status: null, payable: ZERO, openChargeIds: [], since: null };
  const payable = sorted.reduce((a, c) => a.add(c.remaining), ZERO);
  const paid = sorted.reduce((a, c) => a.add(c.paid), ZERO);
  const open = sorted.filter((c) => c.remaining.gt(0)).map((c) => c.id);
  if (first.remaining.lte(0) || payable.lte(0))
    return { status: null, payable, openChargeIds: open, since: first.accrualDate };
  return {
    status: paid.gt(0) ? 'PARTIAL' : 'UNPAID',
    payable,
    openChargeIds: open,
    since: first.accrualDate,
  };
}
