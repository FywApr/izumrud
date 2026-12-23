import { DEFAULT_LOCALE, type KpiCell, type KpiStatus, type KpiUnit } from '@izumrud/shared';
import type { Messages } from '@/shared/i18n';
import { formatDate, formatMoney, formatPercent } from '@/shared/lib/format';

export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

const numberFormat = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 6 });

/** Число строкой → локализованный текст (без float-арифметики: Intl принимает строку). */
export function formatCount(value: string | number): string {
  const s = String(value).trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? numberFormat.format(s as unknown as number) : s;
}

export function formatByUnit(value: string, unit: KpiUnit): string {
  if (unit === 'MONEY_KZT') return formatMoney(value);
  if (unit === 'PERCENT') return formatPercent(value);
  return formatCount(value);
}

/** Подпись статуса; для неутверждённой методики — нейтральная пометка без кода вопроса (код — в подсказке). */
export function statusLabel(status: KpiStatus, _questionId: string | null, m: Messages): string {
  if (status === 'OK') return '';
  return status === 'METHODOLOGY_PENDING' ? m.ad.status.pendingPlaceholder : m.ad.status[status];
}

/** Человекочитаемый источник показателя по коду карточки; незнакомый код — «Данные системы». */
export function sourceLabel(code: string, m: Messages): string {
  return m.ad.card.sources[code] ?? m.ad.card.sourceFallback;
}

export function cellText(cell: KpiCell, unit: KpiUnit, m: Messages): string {
  if (cell.status === 'OK' && cell.value !== null) return formatByUnit(cell.value, unit);
  return statusLabel(cell.status === 'OK' ? 'NO_DATA' : cell.status, cell.questionId, m);
}

export function periodText(p: { from: string; to: string }): string {
  return `${formatDate(p.from)} – ${formatDate(p.to)}`;
}

/** Знак дельты для отображения (значение — строка Decimal). */
export function formatDelta(delta: string, unit: KpiUnit, m: Messages): string {
  const neg = delta.startsWith('-');
  const abs = neg ? delta.slice(1) : delta;
  const sign = neg ? '−' : '+';
  if (unit === 'PERCENT') return `${sign}${formatCount(abs)}${m.ad.card.pointsSuffix}`;
  return `${sign}${formatByUnit(abs, unit)}`;
}

export function isZero(delta: string): boolean {
  return /^-?0+(\.0+)?$/.test(delta);
}
