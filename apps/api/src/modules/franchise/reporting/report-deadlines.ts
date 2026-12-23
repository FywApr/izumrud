import {
  addBusinessDays,
  DAY_MS,
  localMidnight,
  nextDate,
  type WorkingDayFn,
} from '../../tasks/business-calendar.js';

/**
 * Чистая логика сроков отчётности франчайзи (ТЗ 2.5.18). Рабочий календарь — существующий
 * `work_calendar_days` организации (`TasksService.calendar`), без второго календаря.
 * Срок хранится моментом «конец даты срока» (полночь следующих суток по зоне), сравнение — `now >= dueAt`.
 */
export const REPORT_TIME_ZONE = 'Asia/Almaty';

const pad = (n: number) => String(n).padStart(2, '0');

export function monthStartOf(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Первый день месяца + n месяцев (`YYYY-MM-01`). */
export function addMonths(monthStart: string, n: number): string {
  const [y, m] = monthStart.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
}

export function lastDayOfMonth(monthStart: string): string {
  const [y, m] = monthStart.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export type PeriodicKind = 'MONTHLY' | 'QUARTERLY';

/** Период, начинающийся `start`: месяц или квартал (начало квартала — янв/апр/июль/окт). */
export function periodEnd(kind: PeriodicKind, start: string): string {
  return lastDayOfMonth(kind === 'MONTHLY' ? start : addMonths(start, 2));
}

export function isPeriodStart(kind: PeriodicKind, start: string): boolean {
  if (!/^\d{4}-\d{2}-01$/.test(start)) return false;
  return kind === 'MONTHLY' || [1, 4, 7, 10].includes(Number(start.slice(5, 7)));
}

/** Периоды, начавшиеся строго после `after` (дата) и завершённые к `today` (включая его вчерашним днём). */
export function completedPeriodStarts(
  kind: PeriodicKind,
  after: string,
  today: string,
  limit = 36,
): string[] {
  const step = kind === 'MONTHLY' ? 1 : 3;
  let start = monthStartOf(after);
  // Квартал выравнивается по январю/апрелю/июлю/октябрю.
  if (kind === 'QUARTERLY') {
    const m = Number(start.slice(5, 7));
    start = `${start.slice(0, 5)}${pad(m - ((m - 1) % 3))}-01`;
  }
  while (start <= after) start = addMonths(start, step);
  const result: string[] = [];
  while (periodEnd(kind, start) < today && result.length < limit) {
    result.push(start);
    start = addMonths(start, step);
  }
  return result;
}

/** Ближайший рабочий день, начиная с `date` включительно. */
export function onOrNextWorkingDate(date: string, isWorking: WorkingDayFn): string {
  let d = date;
  for (let guard = 0; guard < 400; guard++) {
    if (isWorking(d)) return d;
    d = nextDate(d);
  }
  throw new Error('Рабочий календарь не содержит рабочих дней');
}

/**
 * Дата срока периодического отчёта: `dueDay`-е число месяца, следующего за периодом; нерабочая → следующий
 * рабочий день по календарю организации (ТЗ 2.5.18).
 */
export function periodicDueDate(
  kind: PeriodicKind,
  start: string,
  dueDay: number,
  isWorking: WorkingDayFn,
): string {
  const next = addMonths(monthStartOf(periodEnd(kind, start)), 1);
  const raw = `${next.slice(0, 8)}${pad(dueDay)}`;
  return onOrNextWorkingDate(raw, isWorking);
}

/** Момент срока: конец указанной даты в зоне отчётности. */
export function dueAtOfDate(date: string): Date {
  return new Date(localMidnight(nextDate(date), REPORT_TIME_ZONE));
}

/** Срок доработки: N рабочих дней от момента возврата (как в модуле задач, ТЗ 2.1.29). */
export function revisionDueAt(returnedAt: Date, days: number, isWorking: WorkingDayFn): Date {
  return addBusinessDays(returnedAt, days, REPORT_TIME_ZONE, isWorking);
}

/** Сроки ответа ГО: ответ — N рабочих дней с отправки, эскалация — ещё M рабочих дней. */
export function hqDeadlines(
  submittedAt: Date,
  answerDays: number,
  escalationDays: number,
  isWorking: WorkingDayFn,
): { reviewDueAt: Date; escalationDueAt: Date } {
  const reviewDueAt = addBusinessDays(submittedAt, answerDays, REPORT_TIME_ZONE, isWorking);
  const escalationDueAt = addBusinessDays(reviewDueAt, escalationDays, REPORT_TIME_ZONE, isWorking);
  return { reviewDueAt, escalationDueAt };
}

/**
 * Какое напоминание отправить сейчас: наименьшее число дней из настроенных, окно которого уже открыто
 * (за k календарных суток до срока) и не было открыто в момент установки срока. Более ранние пропущенные
 * напоминания не накапливаются. null — отправлять нечего.
 */
export function reminderDue(
  dueAt: Date,
  deadlineSetAt: Date,
  now: Date,
  daysBefore: readonly number[],
): number | null {
  if (now >= dueAt) return null;
  const open = [...daysBefore]
    .sort((a, b) => a - b)
    .filter((k) => now.getTime() >= dueAt.getTime() - k * DAY_MS)
    .filter((k) => dueAt.getTime() - k * DAY_MS >= deadlineSetAt.getTime());
  return open.length ? (open[0] as number) : null;
}
