/**
 * Атрибуция фактически поступившей оплаты тренеру (ТЗ 2.3.10; docs/employees-payroll-delta.md §5.4).
 * Чистая функция без БД. Цепочка: оплата → распределение (payment_allocations) → начисление →
 * услуга/условия/группа → тренер. Ставки НЕ применяются, деньги не проводятся — только база.
 *
 * Единица базы — строка распределения, активная на `cutoff`:
 *   created_at <= cutoff AND (revoked_at IS NULL OR revoked_at > cutoff).
 *
 * Тренер начисления определяется по приоритету (первое сработавшее правило):
 *   1. Пробное (trial_booking): исключено до ответа Q-PAY-05 (`includeTrials = false`); иначе — тренер пробного.
 *   2. Месяц с переводом (`calculation.segments[]`): доли по `segments[].amount`, тренер сегмента —
 *      `segments[].coachId`. Сегмент — снимок момента оформления перевода, он точнее поля условий.
 *   2а. Перевод внутри месяца при уже сформированном начислении (З3, 17.12.2026): части месяца по версиям
 *      условий (`transferChain`, даты `service_transfers`): «до даты перевода» — условия старой группы,
 *      «с даты» — новой. Вес части — занятия по расписанию части × цена части ÷ занятия месяца (тот же
 *      принцип, что `computeSegmentedMonth`); тренер части — по истории тренеров её группы, иначе тренер условий.
 *   3. Индивидуальные / дополнительные / постановки, а также услуги без группы: тренер условий
 *      (`child_service_conditions.coach_id`), затем тренер услуги (`child_services.coach_id`).
 *   4. Групповая услуга: тренер(ы) группы по истории `group_coach_assignments` на окно начисления
 *      (вес — занятия ребёнка по выбранным дням недели внутри интервала, при их отсутствии — календарные
 *      дни; тот же принцип «по занятиям», что `computeSegmentedMonth`). Правило деления при смене тренера
 *      внутри месяца — предложение, подтверждение — Q-PAY-03. Часть окна, не покрытая историей, относится
 *      к резервному тренеру (п. 5).
 *   5. Резерв (история не покрывает окно / нет групповой истории): тренер условий → тренер услуги.
 *      `condition.coach_id` НЕ обновляется при смене тренера группы, поэтому для групповых услуг он
 *      только запасной вариант, а не основной источник.
 *   Нет тренера ни по одному правилу → строка «неатрибутируемо» (попадает в отчёт сверки).
 *
 * Замены занятий здесь НЕ переносятся (B8, Q-HR-04). Возвраты (refunds) в финансовом модуле берутся из
 * нераспределённого остатка и не трогают распределения, поэтому базу не меняют; если вызывающий код
 * передаёт `reversals` (отрицательные строки в периоде возврата) — они учитываются отдельно.
 */
import type { TariffCategory } from '@izumrud/shared';
import { countLessons, monthEnd, monthStart } from '../../finance/domain/billing.js';
import { D, Decimal, ZERO, round2 } from '../../finance/domain/money.js';

export type AttributionBasis =
  'SEGMENT' | 'TRANSFER' | 'CONDITION_COACH' | 'SERVICE_COACH' | 'GROUP_HISTORY' | 'TRIAL_COACH';

/** Интервал тренера группы, даты включительно (`YYYY-MM-DD`); `to = null` — действующий. */
export interface CoachInterval {
  coachId: string;
  from: string;
  to: string | null;
}

/**
 * Версия условий в цепочке переводов месяца. `validFrom = null` — первая часть (с начала окна начисления),
 * иначе — дата перевода (первый день новых условий).
 */
export interface TransferChainPart {
  validFrom: string | null;
  groupId: string | null;
  /** Тренер версии условий (резерв, если у группы нет истории). */
  coachId: string | null;
  weekdays: number[];
  monthlyPrice: Decimal;
  /** История тренеров группы версии. */
  history: CoachInterval[];
}

export interface ChargeSegmentInput {
  coachId: string | null;
  amount: Decimal | string;
}

export interface AttributionCharge {
  id: string;
  childId: string;
  serviceId: string | null;
  /** Первый день расчётного месяца. */
  period: string;
  category: TariffCategory;
  /** Сумма к оплате родителем до корректировок (ваучерное финансирование сюда не входит). */
  amount: Decimal;
  adjustments: { amount: Decimal; createdAt: Date }[];
  createdAt: Date;
  isTrial: boolean;
  trialCoachId: string | null;
  conditionGroupId: string | null;
  conditionCoachId: string | null;
  serviceCoachId: string | null;
  /** История тренеров группы условий (пусто — нет истории). */
  groupHistory: CoachInterval[];
  /** Цепочка версий условий месяца при переводе (пусто — переводов в окне начисления нет). */
  transferChain?: TransferChainPart[];
  /** `calculation` начисления (только нужные поля). */
  calculation: {
    mode?: string | null;
    from?: string | null;
    to?: string | null;
    weekdays?: number[] | null;
    segments?: ChargeSegmentInput[] | null;
  } | null;
}

export interface AttributionAllocation {
  id: string;
  chargeId: string;
  amount: Decimal;
  source: 'PAYMENT' | 'BALANCE';
  createdAt: Date;
  revokedAt: Date | null;
}

/** Возврат, уменьшающий базу: отрицательная строка в периоде возврата (по умолчанию не передаётся). */
export interface AttributionReversal {
  id: string;
  chargeId: string;
  /** Положительная сумма; в базу входит со знаком минус. */
  amount: Decimal;
  at: Date;
}

export interface AttributionPolicy {
  /** Включать ли пробные (Q-PAY-05). По умолчанию — нет. */
  includeTrials: boolean;
}

export const DEFAULT_ATTRIBUTION_POLICY: AttributionPolicy = { includeTrials: false };

export interface CoachShare {
  /** `null` — доля, для которой тренера определить не удалось. */
  coachId: string | null;
  weight: Decimal;
  basis: AttributionBasis | null;
}

export type ShareResolution =
  { kind: 'SHARES'; shares: CoachShare[] } | { kind: 'EXCLUDED'; reason: 'TRIAL' };

export interface AttributionLine {
  kind: 'ALLOCATION' | 'REFUND_REVERSAL';
  /** id распределения или возврата. */
  sourceId: string;
  chargeId: string;
  childId: string;
  serviceId: string | null;
  coachId: string;
  /** Со знаком: возврат отрицателен. */
  amount: Decimal;
  chargePeriod: string;
  allocationSource: 'PAYMENT' | 'BALANCE' | null;
  basis: AttributionBasis;
}

export interface UnattributedItem {
  kind: 'ALLOCATION' | 'REFUND_REVERSAL' | 'CHARGE_EXPECTED';
  sourceId: string;
  chargeId: string;
  childId: string;
  amount: Decimal;
  chargePeriod: string;
  reason: 'NO_COACH' | 'TRIAL_EXCLUDED';
}

export interface ChildChargeBreakdown {
  chargeId: string;
  childId: string;
  serviceId: string | null;
  coachId: string;
  chargePeriod: string;
  /** Доля тренера в чистом начислении (с корректировками на cutoff). */
  expected: Decimal;
  /** Доля тренера в активных распределениях на cutoff (минус возвраты). */
  paid: Decimal;
  debt: Decimal;
}

export interface AttributionResult {
  lines: AttributionLine[];
  unattributable: UnattributedItem[];
  /** Ожидаемо (если бы все оплатили) по тренерам. */
  expectedByCoach: Map<string, Decimal>;
  /** Факт (атрибутированные распределения) по тренерам. */
  actualByCoach: Map<string, Decimal>;
  breakdown: ChildChargeBreakdown[];
  totals: {
    /** Сумма активных распределений на cutoff во входной области. */
    activeAllocations: Decimal;
    attributed: Decimal;
    unattributable: Decimal;
    excludedTrial: Decimal;
    reversals: Decimal;
    expectedNet: Decimal;
    expectedAttributed: Decimal;
    expectedUnattributable: Decimal;
    expectedExcludedTrial: Decimal;
    attributedFromBalance: Decimal;
  };
}

// ---------------------------------------------------------------------------
// Деление суммы по весам (метод наибольшего остатка до 0,01; сумма частей = сумма)
// ---------------------------------------------------------------------------
export function splitByWeights(amount: Decimal, weights: readonly Decimal[]): Decimal[] {
  if (weights.length === 0) return [];
  const negative = amount.lt(0);
  const abs = amount.abs();
  const total = weights.reduce((a, w) => a.add(w), ZERO);
  if (total.lte(0)) {
    // Нулевые веса: всё — первой части.
    return weights.map((_, i) => (i === 0 ? amount : ZERO));
  }
  const cents = abs.mul(100);
  const exact = weights.map((w) => cents.mul(w).div(total));
  const floors = exact.map((x) => x.floor());
  let rest = cents.sub(floors.reduce((a, x) => a.add(x), ZERO)).toNumber();
  const order = exact
    .map((x, i) => ({ i, frac: x.sub(floors[i]!) }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  const parts = floors.map((f) => f);
  for (const { i } of order) {
    if (rest <= 0) break;
    parts[i] = parts[i]!.add(1);
    rest--;
  }
  return parts.map((c) => {
    const v = c.div(100);
    return negative ? v.neg() : v;
  });
}

// ---------------------------------------------------------------------------
// Определение тренера начисления
// ---------------------------------------------------------------------------
const DIRECT_COACH_CATEGORIES: readonly TariffCategory[] = [
  'INDIVIDUAL',
  'ADDITIONAL',
  'PROGRAM_STAGING',
];

function mergeShares(shares: CoachShare[]): CoachShare[] {
  const byCoach = new Map<string | null, CoachShare>();
  for (const s of shares) {
    if (s.weight.lte(0)) continue;
    const key = s.coachId;
    const prev = byCoach.get(key);
    byCoach.set(
      key,
      prev ? { ...prev, weight: prev.weight.add(s.weight) } : { ...s, weight: s.weight },
    );
  }
  return [...byCoach.values()].sort((a, b) => (a.coachId ?? '￿').localeCompare(b.coachId ?? '￿'));
}

/** Окно начисления внутри месяца периода: calculation.from..to, иначе весь месяц. */
function chargeWindow(charge: AttributionCharge): { from: string; to: string } {
  const mStart = monthStart(charge.period);
  const mEnd = monthEnd(charge.period);
  const from =
    charge.calculation?.from && charge.calculation.from > mStart ? charge.calculation.from : mStart;
  const to = charge.calculation?.to && charge.calculation.to < mEnd ? charge.calculation.to : mEnd;
  return { from, to: to < from ? from : to };
}

function historyShares(
  charge: AttributionCharge,
  fallbackCoachId: string | null,
  fallbackBasis: AttributionBasis | null,
): CoachShare[] | null {
  if (charge.groupHistory.length === 0) return null;
  const { from, to } = chargeWindow(charge);
  const weekdays = charge.calculation?.weekdays ?? [];
  const useLessons = weekdays.length > 0;
  const weightOf = (a: string, b: string) => {
    if (b < a) return 0;
    if (useLessons) return countLessons(a, b, weekdays);
    return (
      Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1
    );
  };
  let covered = 0;
  const shares: CoachShare[] = [];
  for (const h of charge.groupHistory) {
    const a = h.from > from ? h.from : from;
    const b = h.to === null || h.to > to ? to : h.to;
    const w = weightOf(a, b);
    if (w <= 0) continue;
    covered += w;
    shares.push({ coachId: h.coachId, weight: new Decimal(w), basis: 'GROUP_HISTORY' });
  }
  if (covered === 0) return null;
  const total = weightOf(from, to);
  if (total > covered)
    shares.push({
      coachId: fallbackCoachId,
      weight: new Decimal(total - covered),
      basis: fallbackBasis,
    });
  return mergeShares(shares);
}

const addDay = (d: string, n: number): string =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Доли по частям месяца при переводе (З3). `null` — перевода внутри окна начисления нет. */
function transferShares(
  charge: AttributionCharge,
  fallbackCoachId: string | null,
  fallbackBasis: AttributionBasis | null,
): CoachShare[] | null {
  const chain = charge.transferChain ?? [];
  if (chain.length < 2) return null;
  const { from, to } = chargeWindow(charge);
  const mStart = monthStart(charge.period);
  const mEnd = monthEnd(charge.period);
  const unit = (a: string, b: string, weekdays: readonly number[]) => {
    if (b < a) return 0;
    if (weekdays.length > 0) return countLessons(a, b, weekdays);
    return (
      Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1
    );
  };
  const priced = chain.every((p) => p.monthlyPrice.gt(0));
  const shares: CoachShare[] = [];
  let cut = false;
  chain.forEach((part, i) => {
    const next = chain[i + 1];
    const a = part.validFrom && part.validFrom > from ? part.validFrom : from;
    const b = next?.validFrom
      ? addDay(next.validFrom, -1) < to
        ? addDay(next.validFrom, -1)
        : to
      : to;
    if (b < a) return;
    if (i > 0 && part.validFrom && part.validFrom > from && part.validFrom <= to) cut = true;
    const inMonth = unit(mStart, mEnd, part.weekdays);
    if (inMonth <= 0) return;
    const price = priced ? part.monthlyPrice : D(1);
    const w = (x: number) => price.mul(x).div(inMonth);
    let covered = 0;
    for (const h of part.history) {
      const ha = h.from > a ? h.from : a;
      const hb = h.to === null || h.to > b ? b : h.to;
      const n = unit(ha, hb, part.weekdays);
      if (n <= 0) continue;
      covered += n;
      shares.push({ coachId: h.coachId, weight: w(n), basis: 'TRANSFER' });
    }
    const total = unit(a, b, part.weekdays);
    if (total > covered) {
      if (part.coachId)
        shares.push({ coachId: part.coachId, weight: w(total - covered), basis: 'TRANSFER' });
      else
        shares.push({ coachId: fallbackCoachId, weight: w(total - covered), basis: fallbackBasis });
    }
  });
  if (!cut) return null;
  const merged = mergeShares(shares);
  return merged.length > 0 ? merged : null;
}

/** Доли тренеров в начислении (веса сравнимы только внутри одного начисления). */
export function resolveChargeShares(
  charge: AttributionCharge,
  policy: AttributionPolicy = DEFAULT_ATTRIBUTION_POLICY,
): ShareResolution {
  if (charge.isTrial) {
    if (!policy.includeTrials) return { kind: 'EXCLUDED', reason: 'TRIAL' };
    return {
      kind: 'SHARES',
      shares: [{ coachId: charge.trialCoachId, weight: D(1), basis: 'TRIAL_COACH' }],
    };
  }
  const fallback: { coachId: string | null; basis: AttributionBasis | null } =
    charge.conditionCoachId
      ? { coachId: charge.conditionCoachId, basis: 'CONDITION_COACH' }
      : charge.serviceCoachId
        ? { coachId: charge.serviceCoachId, basis: 'SERVICE_COACH' }
        : { coachId: null, basis: null };

  // 2. Месяц с переводом.
  const segments = charge.calculation?.segments ?? [];
  if (charge.calculation?.mode === 'TRANSFER' && segments.length > 0) {
    const weights = segments.map((s) => ({
      coachId: s.coachId,
      weight: D(s.amount),
    }));
    if (weights.some((w) => w.weight.gt(0))) {
      return {
        kind: 'SHARES',
        shares: mergeShares(
          weights.map((w) =>
            w.coachId
              ? { coachId: w.coachId, weight: w.weight, basis: 'SEGMENT' as const }
              : { coachId: fallback.coachId, weight: w.weight, basis: fallback.basis },
          ),
        ),
      };
    }
  }

  // 2а. Перевод внутри месяца при уже сформированном начислении (З3).
  const transferred = transferShares(charge, fallback.coachId, fallback.basis);
  if (transferred) return { kind: 'SHARES', shares: transferred };

  // 3. Индивидуальные/дополнительные/постановки и услуги без группы.
  const direct = DIRECT_COACH_CATEGORIES.includes(charge.category) || !charge.conditionGroupId;
  if (!direct) {
    // 4. Групповая услуга: история тренеров группы.
    const h = historyShares(charge, fallback.coachId, fallback.basis);
    if (h) return { kind: 'SHARES', shares: h };
  }
  // 3/5. Прямой тренер или резерв.
  return {
    kind: 'SHARES',
    shares: [{ coachId: fallback.coachId, weight: D(1), basis: fallback.basis }],
  };
}

export const isActiveAt = (a: { createdAt: Date; revokedAt: Date | null }, cutoff: Date): boolean =>
  a.createdAt <= cutoff && (a.revokedAt === null || a.revokedAt > cutoff);

export function chargeNetAt(charge: AttributionCharge, cutoff: Date): Decimal {
  if (charge.createdAt > cutoff) return ZERO;
  return charge.adjustments
    .filter((x) => x.createdAt <= cutoff)
    .reduce((a, x) => a.add(x.amount), charge.amount);
}

// ---------------------------------------------------------------------------
// Основная функция
// ---------------------------------------------------------------------------
export interface AttributionInput {
  charges: readonly AttributionCharge[];
  allocations: readonly AttributionAllocation[];
  reversals?: readonly AttributionReversal[];
  cutoff: Date;
  policy?: AttributionPolicy;
}

export function attribute(input: AttributionInput): AttributionResult {
  const policy = input.policy ?? DEFAULT_ATTRIBUTION_POLICY;
  const charges = new Map(input.charges.map((c) => [c.id, c]));
  const resolved = new Map<string, ShareResolution>();
  const resolve = (c: AttributionCharge) => {
    let r = resolved.get(c.id);
    if (!r) {
      r = resolveChargeShares(c, policy);
      resolved.set(c.id, r);
    }
    return r;
  };

  const lines: AttributionLine[] = [];
  const unattributable: UnattributedItem[] = [];
  const t = {
    activeAllocations: ZERO,
    attributed: ZERO,
    unattributable: ZERO,
    excludedTrial: ZERO,
    reversals: ZERO,
    expectedNet: ZERO,
    expectedAttributed: ZERO,
    expectedUnattributable: ZERO,
    expectedExcludedTrial: ZERO,
    attributedFromBalance: ZERO,
  };
  const expectedByCoach = new Map<string, Decimal>();
  const actualByCoach = new Map<string, Decimal>();
  const addTo = (m: Map<string, Decimal>, k: string, v: Decimal) =>
    m.set(k, (m.get(k) ?? ZERO).add(v));

  const place = (
    kind: AttributionLine['kind'],
    sourceId: string,
    charge: AttributionCharge,
    signed: Decimal,
    allocationSource: 'PAYMENT' | 'BALANCE' | null,
  ) => {
    const r = resolve(charge);
    if (r.kind === 'EXCLUDED') {
      unattributable.push({
        kind,
        sourceId,
        chargeId: charge.id,
        childId: charge.childId,
        amount: signed,
        chargePeriod: charge.period,
        reason: 'TRIAL_EXCLUDED',
      });
      t.excludedTrial = t.excludedTrial.add(signed);
      return;
    }
    const parts = splitByWeights(
      signed,
      r.shares.map((s) => s.weight),
    );
    r.shares.forEach((s, i) => {
      const part = parts[i]!;
      if (part.eq(0)) return;
      if (!s.coachId || !s.basis) {
        unattributable.push({
          kind,
          sourceId,
          chargeId: charge.id,
          childId: charge.childId,
          amount: part,
          chargePeriod: charge.period,
          reason: 'NO_COACH',
        });
        t.unattributable = t.unattributable.add(part);
        return;
      }
      lines.push({
        kind,
        sourceId,
        chargeId: charge.id,
        childId: charge.childId,
        serviceId: charge.serviceId,
        coachId: s.coachId,
        amount: part,
        chargePeriod: charge.period,
        allocationSource,
        basis: s.basis,
      });
      addTo(actualByCoach, s.coachId, part);
      t.attributed = t.attributed.add(part);
      if (allocationSource === 'BALANCE')
        t.attributedFromBalance = t.attributedFromBalance.add(part);
    });
  };

  const sortedAllocs = [...input.allocations].sort((a, b) => a.id.localeCompare(b.id));
  for (const a of sortedAllocs) {
    if (!isActiveAt(a, input.cutoff)) continue;
    const charge = charges.get(a.chargeId);
    if (!charge) continue; // вне области запроса
    t.activeAllocations = t.activeAllocations.add(a.amount);
    place('ALLOCATION', a.id, charge, a.amount, a.source);
  }
  for (const rv of [...(input.reversals ?? [])].sort((a, b) => a.id.localeCompare(b.id))) {
    if (rv.at > input.cutoff) continue;
    const charge = charges.get(rv.chargeId);
    if (!charge) continue;
    t.reversals = t.reversals.add(rv.amount);
    place('REFUND_REVERSAL', rv.id, charge, rv.amount.neg(), null);
  }

  // Ожидаемо (если бы все оплатили) и расшифровка по начислениям.
  const paidByKey = new Map<string, Decimal>();
  for (const l of lines) {
    const key = `${l.chargeId}|${l.coachId}`;
    paidByKey.set(key, (paidByKey.get(key) ?? ZERO).add(l.amount));
  }
  const breakdown: ChildChargeBreakdown[] = [];
  for (const charge of [...input.charges].sort((a, b) => a.id.localeCompare(b.id))) {
    const net = chargeNetAt(charge, input.cutoff);
    if (net.eq(0)) continue;
    t.expectedNet = t.expectedNet.add(net);
    const r = resolve(charge);
    if (r.kind === 'EXCLUDED') {
      t.expectedExcludedTrial = t.expectedExcludedTrial.add(net);
      continue;
    }
    const parts = splitByWeights(
      net,
      r.shares.map((s) => s.weight),
    );
    r.shares.forEach((s, i) => {
      const part = parts[i]!;
      if (!s.coachId) {
        t.expectedUnattributable = t.expectedUnattributable.add(part);
        return;
      }
      t.expectedAttributed = t.expectedAttributed.add(part);
      addTo(expectedByCoach, s.coachId, part);
      const paid = paidByKey.get(`${charge.id}|${s.coachId}`) ?? ZERO;
      breakdown.push({
        chargeId: charge.id,
        childId: charge.childId,
        serviceId: charge.serviceId,
        coachId: s.coachId,
        chargePeriod: charge.period,
        expected: part,
        paid,
        debt: part.sub(paid),
      });
    });
  }
  return { lines, unattributable, expectedByCoach, actualByCoach, breakdown, totals: t };
}

/** Для тестов и сверки: округление итоговых сумм до тиына. */
export const money2 = (v: Decimal) => round2(v).toFixed(2);
