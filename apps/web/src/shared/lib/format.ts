import { DEFAULT_CURRENCY, DEFAULT_LOCALE, DEFAULT_TIME_ZONE } from '@izumrud/shared';

/**
 * Форматирование для Казахстана. Все даты приходят с сервера в ISO 8601 (UTC) и
 * отображаются в ЯВНО заданной зоне (по умолчанию Asia/Almaty, позже — зона филиала),
 * а не в зоне браузера пользователя.
 */
export interface FormatOptions {
  timeZone?: string;
}

const cache = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let formatter = cache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(DEFAULT_LOCALE, options);
    cache.set(key, formatter);
  }
  return formatter;
}

export function formatDateTime(
  iso: string | null | undefined,
  { timeZone = DEFAULT_TIME_ZONE }: FormatOptions = {},
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter(`dt:${timeZone}`, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDate(
  iso: string | null | undefined,
  { timeZone = DEFAULT_TIME_ZONE }: FormatOptions = {},
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter(`d:${timeZone}`, {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/**
 * Денежная сумма в тенге. Принимает строку-десятичное число (как его отдаёт API из NUMERIC),
 * чтобы не терять точность на float. Intl.NumberFormat поддерживает строковые десятичные значения.
 */
export function formatMoney(
  amount: string | null | undefined,
  currency = DEFAULT_CURRENCY,
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  if (!/^-?\d+(\.\d+)?$/.test(amount)) return '—';
  const formatter = new Intl.NumberFormat(DEFAULT_LOCALE, {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  // Строковый аргумент поддерживается Intl.NumberFormat v3; в типах TS — как StringNumericLiteral.
  return formatter.format(amount as Parameters<Intl.NumberFormat['format']>[0]);
}

const percentFormatter = new Intl.NumberFormat(DEFAULT_LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/**
 * Процент из строки-десятичного числа API («71.5» → «71,5 %»), без пересчёта через float в логике:
 * Intl.NumberFormat принимает строковое значение. Некорректное значение возвращается как есть.
 */
export function formatPercent(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const s = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return `${s} %`;
  return `${percentFormatter.format(s as Parameters<Intl.NumberFormat['format']>[0])} %`;
}

export function initials(fullName: string): string {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
