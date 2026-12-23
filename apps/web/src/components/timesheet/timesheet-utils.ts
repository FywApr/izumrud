import { DEFAULT_TIME_ZONE } from '@izumrud/shared';

export const timesheetKeys = {
  all: ['timesheet'] as const,
  my: ['timesheet', 'my'] as const,
  myReport: (from: string, to: string) => ['timesheet', 'my-report', from, to] as const,
  entries: ['timesheet', 'entries'] as const,
  entry: (id: string) => ['timesheet', 'entry', id] as const,
  report: (employeeId: string, from: string, to: string) =>
    ['timesheet', 'report', employeeId, from, to] as const,
};

const parts = new Intl.DateTimeFormat('sv-SE', {
  timeZone: DEFAULT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** ISO (UTC) → значение поля datetime-local в зоне Asia/Almaty (`YYYY-MM-DDTHH:mm`). */
export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return parts.format(d).replace(' ', 'T');
}

/** Значение datetime-local, понимаемое как время Asia/Almaty (UTC+5, без перехода на летнее время) → ISO. */
export function localInputToIso(local: string): string {
  return `${local}:00+05:00`;
}

const timeFmt = new Intl.DateTimeFormat('ru-RU', {
  timeZone: DEFAULT_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : timeFmt.format(d);
}

export function splitMinutes(total: number): { h: number; m: number } {
  const safe = Math.max(0, Math.round(total));
  return { h: Math.floor(safe / 60), m: safe % 60 };
}

/** Календарная дата YYYY-MM-DD со сдвигом в днях (чистая арифметика по UTC-датам). */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Число дней между датами включительно. */
export function daysBetween(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  );
}

export const MAX_REPORT_DAYS = 62;
