import type { RoyaltyModel, RoyaltySkipReason, RoyaltyStatus } from '@izumrud/shared';
import { addDays, monthEnd, monthStart } from '../../finance/domain/billing.js';
import { D, money, round2, ZERO, type Decimal } from '../../finance/domain/money.js';

/**
 * Чистые правила роялти (ТЗ 2.5.9, 2.5.12; ADR-065). Без обращения к БД: расчёт частей, срок оплаты, статус.
 * Ставок по умолчанию нет: нет модели/ставок — начисления нет, значения не подставляются.
 */

export const ROYALTY_FORMULA =
  'база = Σ распределений на основные услуги, созданных в месяце − Σ отзывов таких распределений в месяце (не меньше 0); ' +
  'процентная часть = база × ставка / 100 (до тиына, половина вверх); начислено = фикс + процентная часть';

export interface VersionTerms {
  model: RoyaltyModel;
  fixedAmount: string | null;
  percent: string | null;
  royaltyStartDate: string | null;
  paymentTermDays: number | null;
}

export interface RoyaltyParts {
  fixedPart: string;
  percent: string | null;
  baseAmount: string | null;
  percentPart: string;
  amount: string;
}

export const usesFixed = (m: RoyaltyModel) => m === 'FIXED' || m === 'FIXED_PLUS_PERCENT';
export const usesPercent = (m: RoyaltyModel) =>
  m === 'PERCENT_OF_PAID_MAIN_REVENUE' || m === 'FIXED_PLUS_PERCENT';

/** Месяц не начисляется: модель выключена, ставок нет или месяц раньше даты начала. */
export function skipReason(terms: VersionTerms, month: string): RoyaltySkipReason | null {
  if (terms.model === 'NONE') return 'MODEL_NONE';
  const fixedOk = terms.fixedAmount !== null && D(terms.fixedAmount).gt(ZERO);
  const pctOk = terms.percent !== null && D(terms.percent).gt(ZERO) && D(terms.percent).lte(100);
  if ((usesFixed(terms.model) && !fixedOk) || (usesPercent(terms.model) && !pctOk))
    return 'RATES_MISSING';
  // Месяц, в который попадает дата начала, начисляется полностью (пропорции ТЗ не задаёт — Q-FR-02d).
  if (terms.royaltyStartDate && month < monthStart(terms.royaltyStartDate)) return 'BEFORE_START';
  return null;
}

/** Части роялти. `net` — чистая база месяца (может быть отрицательной); процент берётся от max(net, 0). */
export function computeParts(terms: VersionTerms, net: Decimal | null): RoyaltyParts {
  const fixedPart = usesFixed(terms.model) ? round2(D(terms.fixedAmount)) : ZERO;
  let baseAmount: string | null = null;
  let percentPart = ZERO;
  if (usesPercent(terms.model)) {
    const base = net && net.gt(ZERO) ? net : ZERO;
    baseAmount = money(base);
    percentPart = round2(base.mul(D(terms.percent)).div(100));
  }
  return {
    fixedPart: money(fixedPart),
    percent: usesPercent(terms.model) ? D(terms.percent).toString() : null,
    baseAmount,
    percentPart: money(percentPart),
    amount: money(fixedPart.add(percentPart)),
  };
}

/** Срок оплаты: только если задан в версии пакета — N календарных дней после конца месяца. */
export function dueDate(month: string, paymentTermDays: number | null): string | null {
  return paymentTermDays === null ? null : addDays(monthEnd(month), paymentTermDays);
}

export interface RoyaltyTotals {
  total: Decimal;
  paid: Decimal;
}

export function royaltyDebt(t: RoyaltyTotals): Decimal {
  const d = t.total.sub(t.paid);
  return d.gt(ZERO) ? d : ZERO;
}

export function royaltyStatus(t: RoyaltyTotals): Exclude<RoyaltyStatus, 'DRAFT'> {
  if (royaltyDebt(t).lte(ZERO)) return 'PAID';
  return t.paid.gt(ZERO) ? 'PARTIALLY_PAID' : 'ACCRUED';
}

export function isOverdue(t: RoyaltyTotals, due: string | null, todayDate: string): boolean {
  return due !== null && royaltyDebt(t).gt(ZERO) && due < todayDate;
}
