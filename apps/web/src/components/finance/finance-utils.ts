import {
  type ObligationStatus,
  type PermissionCode,
  type RecalcStatus,
  type RefundStatus,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import type { StatusTone } from '@/components/common/StatusBadge';
import { accessBranchesApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';

export const REFUND_TONE: Record<RefundStatus, StatusTone> = {
  PENDING: 'warning',
  DONE: 'success',
  CANCELLED: 'neutral',
};
export const RECALC_TONE: Record<RecalcStatus, StatusTone> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};
export const OBLIGATION_TONE: Record<ObligationStatus, StatusTone> = {
  AVAILABLE: 'info',
  REFUND_REQUESTED: 'warning',
  REFUNDED: 'neutral',
};

/** Сумма для формы: до 2 знаков, больше нуля (проверка на сервере повторяется). */
export function isMoney(v: string): boolean {
  return /^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) > 0;
}

/** Доступные филиалы и организации по праву (для фильтров и форм). */
export function useFinanceBranches(permission: PermissionCode) {
  const q = useQuery({
    queryKey: ['access-branches', permission],
    queryFn: () => accessBranchesApi.list(permission),
    staleTime: 60_000,
  });
  const branches = q.data ?? [];
  const orgs = [...new Map(branches.map((b) => [b.organization.id, b.organization])).values()];
  return { branches, orgs, isLoading: q.isLoading };
}

export function useFinanceMessages() {
  return useMessages().fin;
}

export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('ru-RU', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function ruDay(date: string | null | undefined): string {
  if (!date) return '—';
  const [y, m, d] = date.slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

/** Первое число текущего месяца в Алматы. */
export function monthStartIso(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

/**
 * Описания операций приходят с сервера с техническими датами и периодами («от 2026-12-24»,
 * «за 2026-12»): показываем их по-человечески («от 24.12.2026», «за декабрь 2026 г.»).
 */
export function humanizeDescription(text: string): string {
  return text
    .replace(/(\d{4})-(\d{2})-(\d{2})(?!\d)/g, '$3.$2.$1')
    .replace(/(?<![\d.-])(\d{4})-(0[1-9]|1[0-2])(?![\d-])/g, (_m, y: string, mo: string) =>
      monthLabel(`${y}-${mo}`),
    );
}
