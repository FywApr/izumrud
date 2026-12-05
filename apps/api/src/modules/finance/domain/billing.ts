/**
 * Чистые финансовые правила (без БД). Каждое правило ссылается на пункт ТЗ; неутверждённые
 * правила не реализуются как автоматическое движение денег (docs/finance-delta.md, раздел 4).
 */
import {
  SICK_THRESHOLD_DAYS,
  VACATION_DAYS_PER_YEAR,
  VOUCHER_CATEGORIES,
  type ChargeCalculation,
  type TariffCategory,
} from '@izumrud/shared';
import { D, Decimal, ZERO, maxD, minD, money, round2 } from './money.js';

export class BillingError extends Error {}

// ---------------------------------------------------------------------------
// Даты (YYYY-MM-DD)
// ---------------------------------------------------------------------------
function parts(date: string): [number, number, number] {
  return date.split('-').map(Number) as [number, number, number];
}
const utc = (date: string) => {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d);
};
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(date: string, n: number): string {
  return fmt(utc(date) + n * 86_400_000);
}
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}
export function monthEnd(date: string): string {
  const [y, m] = parts(date);
  return fmt(Date.UTC(y, m, 0));
}
export function nextMonth(date: string): string {
  const [y, m] = parts(date);
  return fmt(Date.UTC(y, m, 1));
}
export function prevMonth(date: string): string {
  const [y, m] = parts(date);
  return fmt(Date.UTC(y, m - 2, 1));
}
export function daysInclusive(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / 86_400_000) + 1;
}
/** ISO день недели: 1 = понедельник … 7 = воскресенье. */
export function isoWeekday(date: string): number {
  const d = new Date(utc(date)).getUTCDay();
  return d === 0 ? 7 : d;
}
/** Количество занятий по расписанию ребёнка (выбранные дни недели) в интервале включительно. */
export function countLessons(from: string, to: string, weekdays: readonly number[]): number {
  if (to < from || weekdays.length === 0) return 0;
  const set = new Set(weekdays);
  let count = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (set.has(isoWeekday(d))) count++;
  return count;
}

// ---------------------------------------------------------------------------
// Начисление за месяц (ТЗ 2.2.4, 2.2.5)
// ---------------------------------------------------------------------------
export interface ConditionForBilling {
  category: TariffCategory;
  basePrice: Decimal;
  surchargeAmount: Decimal;
  discountType: string;
  discountPercent: Decimal;
  discountAmount: Decimal;
  discountValidUntil: string | null;
  finalPrice: Decimal;
  parentAmount: Decimal;
  voucherFundingAmount: Decimal;
  /** Выбранные дни ребёнка. */
  weekdays: number[];
  /** Занятий в месяц по тарифу (снимок условий). */
  lessonsPerMonth: number | null;
}

export interface ComputedCharge {
  amount: Decimal;
  voucherFunding: Decimal;
  calculation: ChargeCalculation;
}

function applyDiscount(
  before: Decimal,
  c: ConditionForBilling,
  from: string,
): { amount: Decimal; applied: boolean } {
  // ТЗ 2.1.11: акция и скидки со сроком действуют до даты окончания — после неё не применяются.
  const active =
    c.discountType !== 'NONE' &&
    c.discountPercent.gt(0) &&
    (c.discountValidUntil === null || c.discountValidUntil >= from);
  if (!active) return { amount: ZERO, applied: false };
  return { amount: round2(before.mul(c.discountPercent).div(100)), applied: true };
}

/**
 * Начисление основного обучения за месяц `period` (первое число).
 * Полный месяц — цена условий. Начало не с первого числа (ТЗ 2.2.5):
 *   начисление = цена ÷ N × K, где N = max(занятий по тарифу, занятий за полный месяц по
 *   расписанию ребёнка), K = занятий с даты начала до конца месяца по расписанию ребёнка;
 *   до скидки не больше цены тарифа; скидка — к полученной сумме.
 * Ваучер: ваучерное финансирование и доплата родителя пропорционируются одинаково; долг
 * родителя образует только доплата (ТЗ 2.1.13).
 */
export function computeMonthlyCharge(
  period: string,
  serviceStart: string,
  c: ConditionForBilling,
): ComputedCharge {
  const mStart = monthStart(period);
  const mEnd = monthEnd(period);
  if (serviceStart > mEnd) throw new BillingError('Услуга начинается после расчётного месяца');
  const from = serviceStart > mStart ? serviceStart : mStart;
  const voucher = VOUCHER_CATEGORIES.includes(c.category);
  const notes: string[] = [];

  let base = c.basePrice;
  let surcharge = voucher ? c.surchargeAmount : ZERO;
  let n: number | null = null;
  let k: number | null = null;
  let scheduleLessons: number | null = null;
  let prorated: Decimal | null = null;
  let capped = false;
  let mode: ChargeCalculation['mode'] = 'FULL';

  if (from > mStart) {
    mode = 'PRORATED';
    if (c.weekdays.length === 0)
      throw new BillingError('Не выбраны дни занятий ребёнка — неполный месяц не рассчитать');
    scheduleLessons = countLessons(mStart, mEnd, c.weekdays);
    n = Math.max(c.lessonsPerMonth ?? 0, scheduleLessons);
    k = countLessons(from, mEnd, c.weekdays);
    if (n === 0) throw new BillingError('N = 0: нет занятий по тарифу и расписанию');
    const ratio = (price: Decimal) => round2(price.mul(k as number).div(n as number));
    prorated = ratio(base.add(surcharge));
    const proratedBase = ratio(base);
    const proratedSurcharge = ratio(surcharge);
    // До применения скидки сумма не превышает цену тарифа.
    if (proratedBase.add(proratedSurcharge).gt(base.add(surcharge))) capped = true;
    base = minD(proratedBase, base);
    surcharge = minD(proratedSurcharge, surcharge);
    if (k === 0) notes.push('С даты начала до конца месяца нет занятий по расписанию ребёнка');
  }

  const before = base.add(surcharge);
  // Скидки к ваучерным тарифам не применяются (Q-E6) — в условиях их нет.
  const discount = voucher ? { amount: ZERO, applied: false } : applyDiscount(base, c, from);
  const netBase = base.sub(discount.amount);
  const total = voucher ? surcharge : netBase;
  const voucherFunding = voucher ? netBase : ZERO;
  if (c.discountType !== 'NONE' && !discount.applied && !voucher)
    notes.push('Срок скидки истёк до начала начисляемого периода');

  return {
    amount: total,
    voucherFunding,
    calculation: {
      mode,
      basePrice: money(c.basePrice),
      surcharge: money(voucher ? c.surchargeAmount : ZERO),
      from,
      to: mEnd,
      weekdays: [...c.weekdays].sort((a, b) => a - b),
      n,
      tariffLessons: c.lessonsPerMonth,
      scheduleLessons,
      k,
      proratedAmount: prorated ? money(prorated) : null,
      capped,
      beforeDiscount: money(before),
      discountType: c.discountType,
      discountPercent: money(c.discountPercent),
      discountAmount: money(discount.amount),
      discountApplied: discount.applied,
      voucherFunding: money(voucherFunding),
      total: money(total),
      notes,
    },
  };
}

/** Разовая услуга: одно начисление по зафиксированной стоимости условий. */
export function computeOneTimeCharge(start: string, c: ConditionForBilling): ComputedCharge {
  return {
    amount: c.parentAmount,
    voucherFunding: c.voucherFundingAmount,
    calculation: {
      mode: 'ONE_TIME',
      basePrice: money(c.basePrice),
      surcharge: money(c.surchargeAmount),
      from: start,
      to: start,
      weekdays: [...c.weekdays],
      n: null,
      tariffLessons: c.lessonsPerMonth,
      scheduleLessons: null,
      k: null,
      proratedAmount: null,
      capped: false,
      beforeDiscount: money(c.basePrice.add(c.surchargeAmount)),
      discountType: c.discountType,
      discountPercent: money(c.discountPercent),
      discountAmount: money(c.discountAmount),
      discountApplied: c.discountAmount.gt(0),
      voucherFunding: money(c.voucherFundingAmount),
      total: money(c.parentAmount),
      notes: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Распределение платежа (ТЗ 2.2.10)
// ---------------------------------------------------------------------------
export interface OpenCharge {
  id: string;
  number: string;
  period: string;
  accrualDate: string;
  primary: boolean;
  remaining: Decimal;
}

export interface AllocationLine {
  chargeId: string;
  amount: Decimal;
  explicit: boolean;
}

/** Порядок по умолчанию: старый долг → текущие; при равной дате — основные, доп., номер. */
export function defaultOrder(charges: readonly OpenCharge[]): OpenCharge[] {
  return [...charges].sort(
    (a, b) =>
      a.period.localeCompare(b.period) ||
      a.accrualDate.localeCompare(b.accrualDate) ||
      Number(b.primary) - Number(a.primary) ||
      a.number.localeCompare(b.number),
  );
}

/**
 * Распределяет сумму по открытым начислениям одного ребёнка: явно назначенные — первыми (в
 * указанном порядке), затем по порядку по умолчанию. Излишек — на лицевой счёт (`rest`).
 */
export function allocate(
  amount: Decimal,
  charges: readonly OpenCharge[],
  explicitIds: readonly string[] = [],
): { lines: AllocationLine[]; rest: Decimal } {
  const byId = new Map(charges.map((c) => [c.id, c]));
  for (const id of explicitIds)
    if (!byId.has(id)) throw new BillingError('Назначенное начисление не найдено или уже оплачено');
  const explicitSet = new Set(explicitIds);
  const ordered = [
    ...explicitIds.map((id) => byId.get(id) as OpenCharge),
    ...defaultOrder(charges.filter((c) => !explicitSet.has(c.id))),
  ];
  let rest = amount;
  const lines: AllocationLine[] = [];
  for (const c of ordered) {
    if (rest.lte(0)) break;
    if (c.remaining.lte(0)) continue;
    const part = minD(rest, c.remaining);
    lines.push({ chargeId: c.id, amount: part, explicit: explicitSet.has(c.id) });
    rest = rest.sub(part);
  }
  return { lines, rest };
}

// ---------------------------------------------------------------------------
// Перерасчёты (ТЗ 2.2.15, 2.2.16)
// ---------------------------------------------------------------------------
/** Справка: календарные дни подряд и неоднозначность порога «более 10+ дней» (Q-FIN-03). */
export function sickDays(from: string, to: string) {
  const days = daysInclusive(from, to);
  return {
    consecutiveDays: days,
    // «10+» включает 10, «более 10» — нет: при ровно 10 днях решение за заказчиком.
    thresholdAmbiguous: days === SICK_THRESHOLD_DAYS,
    meetsStrict: days > SICK_THRESHOLD_DAYS,
    belowAnyReading: days < SICK_THRESHOLD_DAYS,
  };
}

/**
 * Отпуск: сумма использованных дней за календарный год без двойного учёта пересечений и
 * превышение лимита 30 дней (ТЗ 2.2.16). Форма не блокируется — только предупреждение.
 */
export function vacationUsage(
  existing: readonly { from: string; to: string }[],
  request: { from: string; to: string },
  limit = VACATION_DAYS_PER_YEAR,
) {
  const used = new Map<number, Set<string>>();
  const mark = (from: string, to: string, into: Map<number, Set<string>>) => {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const y = Number(d.slice(0, 4));
      const set = into.get(y) ?? new Set<string>();
      set.add(d);
      into.set(y, set);
    }
  };
  for (const p of existing) mark(p.from, p.to, used);
  const requested = new Map<number, Set<string>>();
  mark(request.from, request.to, requested);
  let worst = {
    year: Number(request.from.slice(0, 4)),
    usedDays: 0,
    requestDays: 0,
    exceededBy: 0,
  };
  for (const [year, days] of requested) {
    const before = used.get(year) ?? new Set<string>();
    const fresh = [...days].filter((d) => !before.has(d)).length;
    const total = before.size + fresh;
    const exceededBy = Math.max(0, total - limit);
    if (exceededBy >= worst.exceededBy)
      worst = { year, usedDays: before.size, requestDays: fresh, exceededBy };
  }
  return worst;
}

/** Текст предупреждения ТЗ 2.2.16. */
export function vacationWarning(u: { exceededBy: number; usedDays: number; requestDays: number }) {
  if (u.exceededBy <= 0) return null;
  return `Превышен лимит отпуска на ${u.exceededBy} дней · использовано ${
    u.usedDays + u.requestDays
  } из ${VACATION_DAYS_PER_YEAR} · Вы можете сохранить заявление, перерасчёт будет выполнен по правилам школы`;
}

/**
 * Справочная оценка перерасчёта (не утверждённая формула — Q-FIN-03/04): начисление ÷ N × занятий
 * ребёнка в периоде, но не больше начисления. Не проводится автоматически.
 */
export function recalcEstimate(
  chargeNet: Decimal,
  n: number,
  lessonsInPeriod: number,
): Decimal | null {
  if (n <= 0) return null;
  return minD(round2(chargeNet.mul(lessonsInPeriod).div(n)), chargeNet);
}

// ---------------------------------------------------------------------------
// Перевод в середине месяца (ТЗ 2.1.13, редакция Google Docs)
// ---------------------------------------------------------------------------
export interface TransferPart {
  from: string;
  to: string;
  monthlyPrice: Decimal;
}

/**
 * «Стоимость каждой части рассчитывается пропорционально календарным дням действия тарифа, а
 * общая сумма за месяц не может превышать стоимость более дорогого из двух месячных абонементов
 * с учётом скидки» (ТЗ 2.1.13, Google Docs). Месячные цены — с учётом скидки (часть родителя).
 */
export function transferMonthTotal(
  month: string,
  before: TransferPart | null,
  after: TransferPart,
) {
  const daysInMonth = daysInclusive(monthStart(month), monthEnd(month));
  const part = (p: TransferPart) => {
    const days = daysInclusive(p.from, p.to);
    return { days, amount: round2(p.monthlyPrice.mul(days).div(daysInMonth)) };
  };
  const b = before ? part(before) : null;
  const a = part(after);
  const raw = (b?.amount ?? ZERO).add(a.amount);
  const cap = maxD(before?.monthlyPrice ?? ZERO, after.monthlyPrice);
  const total = minD(raw, cap);
  return { daysInMonth, before: b, after: a, raw, cap, total, capped: raw.gt(cap) };
}

// ---------------------------------------------------------------------------
// Должники (ТЗ 2.2.14)
// ---------------------------------------------------------------------------
/**
 * Хронический должник: долг в текущем срезе и минимум в одном предыдущем месячном срезе подряд.
 * `monthsWithDebt` — месяцы (YYYY-MM-01), в срезах которых был долг. Возвращает число месяцев
 * подряд, заканчивая текущим.
 */
export function debtStreak(current: string, monthsWithDebt: ReadonlySet<string>): number {
  let streak = 0;
  for (let m = monthStart(current); monthsWithDebt.has(m); m = prevMonth(m)) streak++;
  return streak;
}

export function debtorBadge(streak: number): { kind: 'NEW' | 'CHRONIC'; months: number } {
  return streak >= 2 ? { kind: 'CHRONIC', months: streak } : { kind: 'NEW', months: 1 };
}

export { D };
