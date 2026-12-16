import { KPI_CODES, KPI_WEIGHT_TOTAL, type KpiCode } from '@izumrud/shared';
import type { Messages } from '@/shared/i18n';

/**
 * Клиентская проверка вводимых чисел. Значения остаются строками (никаких float и арифметики с деньгами);
 * точность и границы — как в колонках БД и проверках сервера (settings-common.ts), сервер проверяет повторно.
 */
export type DecimalKind = 'money' | 'percent' | 'weight' | 'plan' | 'hours';

const SPECS: Record<DecimalKind, { int: number; frac: number; max?: number }> = {
  money: { int: 12, frac: 2 },
  percent: { int: 3, frac: 4, max: 100 },
  weight: { int: 3, frac: 2, max: 100 },
  plan: { int: 10, frac: 4 },
  hours: { int: 4, frac: 2 },
};

/** Приводит ввод к виду для API: пробелы убираются, запятая → точка. */
export function normalizeDecimal(raw: string): string {
  return raw.trim().replace(',', '.');
}

export function isDecimal(raw: string, kind: DecimalKind): boolean {
  const spec = SPECS[kind];
  const value = normalizeDecimal(raw);
  if (!new RegExp(`^\\d{1,${spec.int}}(\\.\\d{1,${spec.frac}})?$`).test(value)) return false;
  if (spec.max === undefined) return true;
  const [whole = '0', frac = ''] = value.split('.');
  const wholeNum = Number(whole);
  return wholeNum < spec.max || (wholeNum === spec.max && /^0*$/.test(frac));
}

/** Текст ошибки поля или null; пустое необязательное поле — допустимо. */
export function decimalError(
  raw: string,
  kind: DecimalKind,
  v: Messages['pay']['validation'],
  required = false,
): string | null {
  if (raw.trim() === '') return required ? v.required : null;
  return isDecimal(raw, kind) ? null : v[kind];
}

export function integerError(raw: string, v: Messages['pay']['validation']): string | null {
  if (raw.trim() === '') return null;
  return /^\d{1,6}$/.test(raw.trim()) ? null : v.integer;
}

/** Строка веса в сотых долях (целое число) — точная сумма без float; null — значение некорректно. */
function toHundredths(raw: string): number | null {
  const value = normalizeDecimal(raw);
  if (!isDecimal(value, 'weight')) return null;
  const [whole = '0', frac = ''] = value.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

export interface WeightRow {
  enabled: boolean;
  weightPercent: string;
}

/** Σ весов включённых KPI (ТЗ 2.3.13): должна быть ровно 100 %. Возвращает строку суммы и признак. */
export function sumEnabledWeights(rows: readonly WeightRow[]): { total: string; ok: boolean } {
  // Ни один KPI не включён — правило не применяется (как на сервере, validateKpiWeights).
  if (!rows.some((r) => r.enabled)) return { total: '0', ok: true };
  let sum = 0;
  for (const r of rows) {
    if (!r.enabled) continue;
    sum += toHundredths(r.weightPercent) ?? 0;
  }
  const whole = Math.trunc(sum / 100);
  const frac = String(sum % 100).padStart(2, '0');
  const total =
    frac === '00' ? String(whole) : frac.endsWith('0') ? `${whole}.${frac[0]}` : `${whole}.${frac}`;
  return { total, ok: total === KPI_WEIGHT_TOTAL };
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Месяц `ГГГГ-ММ` из значения API (`ГГГГ-ММ-ДД`). */
export function monthOf(date: string | null | undefined): string {
  return date ? date.slice(0, 7) : '';
}

/** Строки KPI формы в порядке ТЗ 2.3.13; значения — строки. */
export interface KpiFormRow {
  kpi: KpiCode;
  enabled: boolean;
  plan: string;
  weightPercent: string;
  fund: string;
}

export function emptyKpiRows(): KpiFormRow[] {
  return KPI_CODES.map((kpi) => ({
    kpi,
    enabled: false,
    plan: '0',
    weightPercent: '0',
    fund: '0',
  }));
}
