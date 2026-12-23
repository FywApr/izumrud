import type { RoyaltySkipReason, RoyaltyStatus } from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import { toApiError } from '@/shared/api/errors';
import type { Messages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

export const ROYALTY_STATUS_TONE: Record<RoyaltyStatus, StatusTone> = {
  DRAFT: 'neutral',
  ACCRUED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
};

export const ALL = '__all__';

export const royaltyKeys = {
  all: ['franchise', 'royalty'] as const,
  list: (q: object) => ['franchise', 'royalty', 'list', q] as const,
  summary: (organizationId: string | undefined) =>
    ['franchise', 'royalty', 'summary', organizationId ?? null] as const,
  detail: (id: string) => ['franchise', 'royalty', 'detail', id] as const,
  organizations: ['franchise', 'royalty', 'organizations'] as const,
};

/** Месяц `YYYY-MM` в зоне сети (Asia/Almaty). */
export const currentMonth = (): string => todayInAlmaty().slice(0, 7);

/** Предыдущий месяц `YYYY-MM`: начислять роялти можно только за закрытый месяц. */
export function previousMonth(): string {
  const [y, m] = currentMonth().split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export const isMonth = (v: string | null | undefined): v is string =>
  typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export const monthToApi = (m: string): string => `${m}-01`;

const MONTH_NAMES = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

/** «ноябрь 2026» из `2026-11-01` / `2026-11` (без часовых поясов: месяц — календарная величина). */
export function monthLabel(value: string): string {
  const y = value.slice(0, 4);
  const mm = Number(value.slice(5, 7));
  const name = MONTH_NAMES[mm - 1];
  return name ? `${name} ${y}` : value;
}

/** Ключ идемпотентности: одно открытие диалога — один ключ (повторная отправка не создаёт дубль). */
export function newRequestKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Денежная строка равна нулю («0», «0.00»). */
export const isZeroMoney = (v: string | null | undefined): boolean =>
  v === null || v === undefined || /^-?0+(\.0+)?$/.test(v);

/** Отрицательная сумма (для оформления корректировок/долга). */
export const isNegativeMoney = (v: string): boolean => v.trim().startsWith('-') && !isZeroMoney(v);

/** Десятичное число строкой: запятая → точка, пробелы убираются (без float). */
export const normalizeAmount = (v: string): string => v.trim().replace(/\s/g, '').replace(',', '.');

/** Текст «не начисляется» для причин, связанных с пакетом/моделью; иначе — сообщение сервера. */
export function skipText(reason: RoyaltySkipReason, serverMessage: string, m: Messages): string {
  if (reason === 'NO_PACKAGE' || reason === 'MODEL_NONE' || reason === 'RATES_MISSING') {
    return serverMessage
      ? `${m.roy.skip.noModelPrefix}. ${serverMessage}`
      : m.roy.skip.noModelPrefix;
  }
  return serverMessage;
}

export function isConflict(error: unknown): boolean {
  return Boolean(error) && toApiError(error).status === 409;
}

/** Текст ошибки операции: детали валидации сервера или сообщение; сеть — запасной текст. */
export function opErrorMessage(error: unknown, fallback: string): string {
  const e = toApiError(error);
  const details = e.details?.flatMap((d) => d.messages).filter(Boolean);
  if (details && details.length > 0) return details.join('; ');
  return e.status === 0 ? fallback : e.message || fallback;
}
