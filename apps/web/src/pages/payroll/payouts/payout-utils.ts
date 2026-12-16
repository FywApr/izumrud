import type {
  PayoutStatus,
  PayrollPayoutView,
  PayrollPeriodStatus,
  PayrollStatementPayouts,
} from '@izumrud/shared';
import { toApiError } from '@/shared/api/errors';
import type { Messages } from '@/shared/i18n';

const MONEY_RE = /^-?\d{1,12}(\.\d{1,2})?$/;

/**
 * Денежная строка в целых тиынах (BigInt) — только для сравнения с остатком из ответа сервера.
 * Никакой арифметики с плавающей точкой; null — строка не является суммой.
 */
export function toCents(raw: string): bigint | null {
  const v = raw.trim().replace(',', '.');
  if (!MONEY_RE.test(v)) return null;
  const negative = v.startsWith('-');
  const [whole = '0', frac = ''] = (negative ? v.slice(1) : v).split('.');
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0') || '0');
  return negative ? -cents : cents;
}

export interface PayoutFormValues {
  amount: string;
  paidOn: string;
  method: string;
  reference: string;
}

export type PayoutFormErrors = Partial<Record<keyof PayoutFormValues, string>>;

export const METHOD_MAX = 60;
export const REFERENCE_MAX = 120;

/**
 * Проверка формы выплаты (ТЗ 2.3.12; ограничения DTO RegisterPayoutDto): сумма > 0, до 2 знаков, не больше
 * остатка, который вернул сервер; дата не в будущем; способ обязателен. Сервер проверяет всё повторно.
 */
export function validatePayout(
  v: PayoutFormValues,
  remaining: string,
  today: string,
  m: Messages['payPay']['form']['errors'],
): PayoutFormErrors {
  const errors: PayoutFormErrors = {};
  const amount = v.amount.trim();
  if (!amount) errors.amount = m.amountRequired;
  else {
    const cents = amount.startsWith('-') ? null : toCents(amount);
    const limit = toCents(remaining);
    if (cents === null) errors.amount = m.amountFormat;
    else if (cents <= 0n) errors.amount = m.amountPositive;
    else if (limit !== null && cents > limit) errors.amount = m.amountOverRemainder(remaining);
  }
  if (!v.paidOn) errors.paidOn = m.dateRequired;
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(v.paidOn)) errors.paidOn = m.dateRequired;
  else if (v.paidOn > today) errors.paidOn = m.dateFuture;
  if (!v.method.trim()) errors.method = m.methodRequired;
  else if (v.method.trim().length > METHOD_MAX) errors.method = m.tooLong(METHOD_MAX);
  if (v.reference.trim().length > REFERENCE_MAX) errors.reference = m.tooLong(REFERENCE_MAX);
  return errors;
}

/** Нормализованное тело запроса: сумма с точкой, пустые реквизиты не отправляются. */
export function payoutBody(v: PayoutFormValues) {
  return {
    amount: v.amount.trim().replace(',', '.'),
    paidOn: v.paidOn,
    method: v.method.trim(),
    reference: v.reference.trim() || undefined,
  };
}

/** Регистрация выплаты: только утверждённый период, актуальная ведомость, право и остаток > 0. */
export function canRegisterPayout(
  periodStatus: PayrollPeriodStatus,
  isCurrent: boolean,
  canManage: boolean,
  payouts: PayrollStatementPayouts | undefined,
): boolean {
  if (!payouts || !canManage || !isCurrent || periodStatus !== 'APPROVED') return false;
  const rest = toCents(payouts.summary.remaining);
  return rest !== null && rest > 0n;
}

/** Отмена: только действующая выплата (не отмена и не отменённая) в утверждённом, ещё не выплаченном периоде. */
export function canReversePayout(
  item: PayrollPayoutView,
  periodStatus: PayrollPeriodStatus,
  isCurrent: boolean,
  canManage: boolean,
): boolean {
  return (
    canManage &&
    isCurrent &&
    periodStatus === 'APPROVED' &&
    item.kind === 'PAYOUT' &&
    !item.reversed
  );
}

export type PayoutConflict = 'PERIOD_PAID' | 'NOT_ALLOWED' | 'LIMIT' | 'KEY_REUSED' | 'OTHER';

/**
 * Разбор 409 выплат по машинным кодам ADR-057. У PAYROLL_PAYOUT_NOT_ALLOWED несколько причин; закрытый
 * период выделяется только для заголовка (текст сервера показывается всегда).
 */
export function classifyPayoutConflict(error: unknown): PayoutConflict | null {
  const e = toApiError(error);
  if (e.status !== 409) return null;
  if (e.code === 'PAYROLL_PAYOUT_LIMIT_EXCEEDED') return 'LIMIT';
  if (e.code === 'IDEMPOTENCY_KEY_REUSED') return 'KEY_REUSED';
  if (e.code === 'PAYROLL_PAYOUT_NOT_ALLOWED')
    return /полностью выплачен/i.test(e.message) ? 'PERIOD_PAID' : 'NOT_ALLOWED';
  return 'OTHER';
}

/** 409 TEMPLATE_NOT_UPLOADED: нет действующего шаблона расчётного листа. */
export function isTemplateMissing(error: unknown): boolean {
  const e = toApiError(error);
  return e.status === 409 && e.code === 'TEMPLATE_NOT_UPLOADED';
}

export const PAYOUT_STATUS_ORDER: PayoutStatus[] = [
  'TO_PAY',
  'IN_PROGRESS',
  'PAID',
  'NOT_REQUIRED',
];
