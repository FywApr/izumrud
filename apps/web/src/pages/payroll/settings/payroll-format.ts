import { PERMISSIONS } from '@izumrud/shared';
import { useAuth } from '@/shared/auth/auth-context';
import { todayInAlmaty } from '@/shared/lib/files';

/** Текущий месяц `ГГГГ-ММ` в зоне Asia/Almaty. */
export function currentMonth(): string {
  return todayInAlmaty().slice(0, 7);
}

/** Права на запись и утверждение (серверная проверка остаётся обязательной). */
export function usePayrollRights() {
  const { can } = useAuth();
  return {
    canManage: can(PERMISSIONS.PAYROLL_SETTINGS_MANAGE),
    canApprove: can(PERMISSIONS.PAYROLL_TAXES_APPROVE),
  };
}

/** «Декабрь 2026» из даты `ГГГГ-ММ-ДД` или месяца `ГГГГ-ММ` (без зависимости от зоны браузера). */
export function formatMonthLabel(value: string | null | undefined): string {
  if (!value || !/^\d{4}-\d{2}/.test(value)) return '—';
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00Z`);
  return new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(date)
    .replace(/^./, (c) => c.toUpperCase());
}

/** Процент строкой с подписью «%» (значение приходит от API, без вычислений). */
export function formatPercentStr(value: string | null | undefined): string {
  return value === null || value === undefined || value === '' ? '—' : `${value} %`;
}
