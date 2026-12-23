import type {
  AuditRatingThreshold,
  AuditRatingView,
  WeightedPassShareParams,
} from '@izumrud/shared';
import { D, Decimal as DecimalClass, ZERO, type Decimal } from '../finance/domain/money.js';

/**
 * Расчёт аудит-рейтинга по утверждённой методике (ТЗ 2.5.11; Q-FR-11). Только прозрачная формула с параметрами
 * заказчика; констант в коде нет. Чистые функции — без БД.
 */

export interface ApprovedMethodology {
  id: string;
  version: number;
  formula: 'WEIGHTED_PASS_SHARE';
  params: WeightedPassShareParams;
  thresholds: AuditRatingThreshold[];
}

export interface RatingInput {
  items: Array<{ id: string; weight: Decimal | string | number | null }>;
  /** Результат по пункту: PASS / FAIL / NOT_APPLICABLE; нет записи — пункт не оценивается. */
  verdicts: ReadonlyMap<string, 'PASS' | 'FAIL' | 'NOT_APPLICABLE' | null>;
  criticalFindings: number;
}

export function pendingRating(): AuditRatingView {
  return {
    value: null,
    status: 'METHODOLOGY_PENDING',
    reason: 'Методика расчёта рейтинга не утверждена; показаны только факты',
    methodologyVersion: null,
  };
}

const NUM = /^\d{1,9}(\.\d{1,4})?$/;

/** Проверка параметров методики при создании; пустой список — корректно. */
export function methodologyIssues(
  params: WeightedPassShareParams,
  thresholds: readonly AuditRatingThreshold[],
): string[] {
  const issues: string[] = [];
  const scale = NUM.test(params.scale) ? D(params.scale) : null;
  if (!scale || scale.lte(ZERO)) issues.push('scale: положительное число (до 4 знаков)');
  if (!NUM.test(params.defaultItemWeight) || D(params.defaultItemWeight).lte(ZERO))
    issues.push('defaultItemWeight: положительное число (до 4 знаков)');
  if (!Number.isInteger(params.decimals) || params.decimals < 0 || params.decimals > 4)
    issues.push('decimals: целое 0–4');
  if (params.criticalCap) {
    if (!NUM.test(params.criticalCap.maxValue)) issues.push('criticalCap.maxValue: число');
    else if (scale && D(params.criticalCap.maxValue).gt(scale))
      issues.push('criticalCap.maxValue не может быть больше scale');
  }
  const seen = new Set<string>();
  for (const t of thresholds) {
    if (!NUM.test(t.min)) issues.push(`thresholds: некорректная граница «${t.min}»`);
    else if (scale && D(t.min).gt(scale)) issues.push(`thresholds: граница ${t.min} больше scale`);
    if (!t.label.trim()) issues.push('thresholds: у уровня нет названия');
    if (seen.has(t.min)) issues.push(`thresholds: повторяется граница ${t.min}`);
    seen.add(t.min);
  }
  return issues;
}

export function levelFor(
  value: Decimal,
  thresholds: readonly AuditRatingThreshold[],
): string | null {
  const sorted = [...thresholds].sort((a, b) => D(b.min).cmp(D(a.min)));
  return sorted.find((t) => value.gte(D(t.min)))?.label ?? null;
}

export function computeAuditRating(input: RatingInput, m: ApprovedMethodology): AuditRatingView {
  const def = D(m.params.defaultItemWeight);
  let pass = ZERO;
  let rated = ZERO;
  for (const item of input.items) {
    const v = input.verdicts.get(item.id) ?? null;
    if (v !== 'PASS' && v !== 'FAIL') continue;
    const w = item.weight === null ? def : D(item.weight);
    rated = rated.add(w);
    if (v === 'PASS') pass = pass.add(w);
  }
  if (rated.lte(ZERO))
    return {
      value: null,
      status: 'NO_DATA',
      reason: 'Нет оцениваемых пунктов (пройден/не пройден)',
      methodologyVersion: m.version,
    };
  let value = pass.div(rated).mul(D(m.params.scale));
  let capped = false;
  if (m.params.criticalCap && input.criticalFindings > 0) {
    const cap = D(m.params.criticalCap.maxValue);
    if (value.gt(cap)) {
      value = cap;
      capped = true;
    }
  }
  value = value.toDecimalPlaces(m.params.decimals, DecimalClass.ROUND_HALF_UP);
  return {
    value: value.toFixed(m.params.decimals),
    status: 'CALCULATED',
    reason: `Методика v${m.version}: ${capped ? 'ограничено критическим нарушением' : 'взвешенная доля пройденных пунктов'}`,
    methodologyVersion: m.version,
    level: levelFor(value, m.thresholds),
    capped,
  };
}
