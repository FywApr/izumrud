import {
  FRANCHISE_REPORT_STATUSES,
  type FranchiseReportStatus,
  type FranchiseReportView,
} from '@izumrud/shared';
import type { StatusTone } from '@/components/common/StatusBadge';
import { todayInAlmaty } from '@/shared/lib/files';

export const REPORT_STATUS_TONE: Record<FranchiseReportStatus, StatusTone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  IN_REVIEW: 'warning',
  NEEDS_REVISION: 'warning',
  ACCEPTED: 'success',
};

export const ALL = '__all__';

export const reportKeys = {
  all: ['franchise', 'reports'] as const,
  list: (q: object) => ['franchise', 'reports', 'list', q] as const,
  detail: (id: string) => ['franchise', 'reports', 'detail', id] as const,
  summary: (organizationId: string | undefined) =>
    ['franchise', 'reports', 'summary', organizationId ?? null] as const,
  types: ['franchise', 'reports', 'types'] as const,
  settings: ['franchise', 'reports', 'settings'] as const,
  restriction: (organizationId: string) => ['franchise', 'restriction', organizationId] as const,
  organizations: ['franchise', 'reports', 'organizations'] as const,
  candidates: (organizationId: string) =>
    ['franchise', 'reports', 'candidates', organizationId] as const,
};

export function parseStatus(v: string | null): FranchiseReportStatus | undefined {
  return FRANCHISE_REPORT_STATUSES.find((s) => s === v);
}

export const isDay = (v: string | null | undefined): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Период отчёта: месяц/квартал/разовый — по границам периода, без привязки к зоне (даты календарные). */
export function periodLabel(
  r: Pick<FranchiseReportView, 'periodStart' | 'periodEnd' | 'periodicity'>,
): string {
  const [y, m] = r.periodStart.split('-').map(Number) as [number, number];
  const MONTHS = [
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
  if (r.periodicity === 'MONTHLY') return `${MONTHS[m - 1]} ${y}`;
  if (r.periodicity === 'QUARTERLY') return `${Math.floor((m - 1) / 3) + 1} кв. ${y}`;
  return r.periodStart === r.periodEnd
    ? r.periodStart.split('-').reverse().join('.')
    : `${r.periodStart.split('-').reverse().join('.')} — ${r.periodEnd.split('-').reverse().join('.')}`;
}

/** Конец выбранного дня в Asia/Almaty (UTC+5 без перехода на летнее время) → ISO для API. */
export function almatyEndOfDayIso(day: string): string {
  return `${day}T23:59:59+05:00`;
}

export const isPastDayAlmaty = (day: string): boolean => day < todayInAlmaty();

/** «3, 1» → [3, 1]; null — если строка некорректна (до 5 различных целых 1–60). */
export function parseReminderDays(text: string): number[] | null {
  const parts = text
    .split(/[,;\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 1 || parts.length > 5) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > 60)) return null;
  if (new Set(nums).size !== nums.length) return null;
  return nums;
}
