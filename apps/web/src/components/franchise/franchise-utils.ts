import {
  ROYALTY_MODEL_LABELS,
  type FranchisePackageVersionView,
  type FranchiseRegistrationStatus,
  type FranchiseStatus,
} from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import { toApiError } from '@/shared/api/errors';
import { formatMoney } from '@/shared/lib/format';

export const FRANCHISE_STATUS_TONE: Record<FranchiseStatus, StatusTone> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  ARCHIVED: 'neutral',
};

export const REGISTRATION_STATUS_TONE: Record<FranchiseRegistrationStatus, StatusTone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  IN_REVIEW: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
};

export const PHONE_RE = /^[+0-9()\s-]{5,20}$/;
export const BIN_RE = /^[0-9]{12}$/;

/** Пустая строка → null (API ожидает null/отсутствие, а не пустую строку). */
export function nullIfEmpty(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/** Десятичное число строкой: пробелы убираются, запятая заменяется точкой (деньги и проценты не проходят через float). */
export function normalizeDecimal(value: string): string {
  return value.trim().replace(',', '.');
}

export function isForbiddenError(error: unknown): boolean {
  return Boolean(error) && toApiError(error).status === 403;
}

/** Сообщение об ошибке действия: детали валидации сервера (если есть) или текст ошибки. */
export function actionErrorMessage(error: unknown, fallback: string): string {
  const e = toApiError(error);
  const details = e.details?.flatMap((d) => d.messages).filter(Boolean);
  if (details && details.length > 0) return details.join('; ');
  return e.status === 0 ? fallback : e.message || fallback;
}

/** Процент строкой API (до 4 знаков) — показывается без округления. */
export function percentText(value: string): string {
  return `${value.replace('.', ',')} %`;
}

/** Краткая подпись роялти для таблиц. */
export function royaltyBrief(v: FranchisePackageVersionView): string {
  const parts: string[] = [];
  if (v.fixedAmount) parts.push(formatMoney(v.fixedAmount));
  if (v.percent) parts.push(percentText(v.percent));
  const head = ROYALTY_MODEL_LABELS[v.royaltyModel];
  return parts.length > 0 ? `${head}: ${parts.join(' + ')}` : head;
}
