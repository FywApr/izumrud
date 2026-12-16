import { KPI_CODES, type KpiCode } from '@izumrud/shared';
import { D, Decimal, ZERO, minD, round2, sum } from '../../finance/domain/money.js';

/**
 * Чистая формула KPI администратора (ТЗ 2.3.13, 2.3.15). Без доступа к БД, только Decimal.
 *
 *   премия по KPI = фонд × вес × min(факт / план, 1)
 *
 * - вес задаётся в процентах (50 = 50 %), в формуле используется доля вес / 100;
 * - сумма весов включённых KPI равна 100 % (validateKpiWeights);
 * - нулевой план — показатель не участвует (премия 0, статус EXCLUDED_ZERO_PLAN), веса других
 *   KPI не перераспределяются (не утверждено, Q-PAY-08);
 * - выключенный KPI не участвует (EXCLUDED_DISABLED): переменные части по умолчанию выключены;
 * - нулевой факт при ненулевом плане — премия 0.
 *
 * Округление: ROUND_HALF_UP до 2 знаков на уровне КОМПОНЕНТА (премия одного KPI), как `round2`
 * финансового модуля (finance/domain/money.ts); промежуточные значения не округляются, кроме
 * показателя выполнения (6 знаков, только для показа). Итог — сумма уже округлённых компонентов.
 */

export type KpiComponentStatus = 'INCLUDED' | 'EXCLUDED_DISABLED' | 'EXCLUDED_ZERO_PLAN';

export interface KpiInput {
  kpi: KpiCode;
  enabled: boolean;
  plan: Decimal | string;
  weightPercent: Decimal | string;
  fund: Decimal | string;
  fact: Decimal | string;
}

export interface KpiComponent {
  kpi: KpiCode;
  status: KpiComponentStatus;
  plan: Decimal;
  fact: Decimal;
  weightPercent: Decimal;
  fund: Decimal;
  /** min(факт/план, 1); null — показатель не участвует. */
  achievement: Decimal | null;
  /** Премия, округлённая до 2 знаков. */
  bonus: Decimal;
}

export class KpiCalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KpiCalculationError';
  }
}

const HUNDRED = new Decimal(100);
const ONE = new Decimal(1);

function nonNegative(value: Decimal | string, name: string): Decimal {
  const d = D(value);
  if (!d.isFinite() || d.isNaN()) throw new KpiCalculationError(`${name}: некорректное число`);
  if (d.isNegative())
    throw new KpiCalculationError(`${name}: значение не может быть отрицательным`);
  return d;
}

export function computeKpiComponent(input: KpiInput): KpiComponent {
  const plan = nonNegative(input.plan, 'план');
  const fact = nonNegative(input.fact, 'факт');
  const weight = nonNegative(input.weightPercent, 'вес');
  const fund = nonNegative(input.fund, 'фонд');
  if (weight.gt(HUNDRED)) throw new KpiCalculationError('вес: не более 100 %');
  const base = { kpi: input.kpi, plan, fact, weightPercent: weight, fund };
  if (!input.enabled) {
    return { ...base, status: 'EXCLUDED_DISABLED', achievement: null, bonus: ZERO };
  }
  if (plan.isZero()) {
    return { ...base, status: 'EXCLUDED_ZERO_PLAN', achievement: null, bonus: ZERO };
  }
  const achievement = minD(fact.div(plan), ONE);
  const bonus = round2(fund.mul(weight).div(HUNDRED).mul(achievement));
  return {
    ...base,
    status: 'INCLUDED',
    achievement: achievement.toDecimalPlaces(6, Decimal.ROUND_HALF_UP),
    bonus,
  };
}

export function computeKpiBonuses(inputs: readonly KpiInput[]): {
  components: KpiComponent[];
  total: Decimal;
} {
  const seen = new Set<KpiCode>();
  for (const input of inputs) {
    if (seen.has(input.kpi)) throw new KpiCalculationError(`KPI ${input.kpi} указан дважды`);
    seen.add(input.kpi);
  }
  const components = inputs.map(computeKpiComponent);
  return { components, total: sum(components.map((c) => c.bonus)) };
}

/**
 * Σ весов включённых KPI = 100 % (ТЗ 2.3.13). Если ни один KPI не включён — допустимо
 * (переменные части выключены по умолчанию). Возвращает текст ошибки или null.
 */
export function validateKpiWeights(
  items: readonly { enabled: boolean; weightPercent: Decimal | string }[],
): string | null {
  const enabled = items.filter((i) => i.enabled);
  if (enabled.length === 0) return null;
  const total = sum(enabled.map((i) => i.weightPercent));
  if (!total.eq(HUNDRED)) {
    return `Сумма весов включённых KPI должна быть 100 % (сейчас ${total.toFixed()} %)`;
  }
  return null;
}

export function isKpiCode(value: string): value is KpiCode {
  return (KPI_CODES as readonly string[]).includes(value);
}
