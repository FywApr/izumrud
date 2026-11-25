/**
 * Рабочий календарь организации (ТЗ 2.1.29: «2 рабочих дня по календарю организации»).
 * По умолчанию рабочие дни — пн–пт; исключения (праздники, перенесённые рабочие дни) задаются
 * таблицей `work_calendar_days`. Время считается в зоне филиала: «рабочий день» — полные сутки
 * рабочей даты (часы работы организацией не заданы, Q-T2).
 */
export const DAY_MS = 86_400_000;

export type WorkingDayFn = (date: string) => boolean;

/** Смещение зоны относительно UTC на момент времени (мс). */
function offsetMs(t: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(t))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(t / 1000) * 1000;
}

export function localDate(t: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(t);
}

/** Начало локальных суток даты (момент UTC). */
export function localMidnight(date: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - offsetMs(guess, timeZone);
  return guess - offsetMs(first, timeZone);
}

export function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function defaultWorkingDay(exceptions: ReadonlyMap<string, boolean>): WorkingDayFn {
  return (date) => {
    const exception = exceptions.get(date);
    if (exception !== undefined) return exception;
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return weekday !== 0 && weekday !== 6;
  };
}

/** Рабочее время (мс) между двумя моментами — только по рабочим датам. */
export function businessMsBetween(
  from: Date,
  to: Date,
  timeZone: string,
  isWorking: WorkingDayFn,
): number {
  if (to <= from) return 0;
  let total = 0;
  let date = localDate(from, timeZone);
  for (let guard = 0; guard < 3700; guard++) {
    const start = localMidnight(date, timeZone);
    const end = localMidnight(nextDate(date), timeZone);
    if (start >= to.getTime()) break;
    if (isWorking(date)) {
      const a = Math.max(start, from.getTime());
      const b = Math.min(end, to.getTime());
      if (b > a) total += b - a;
    }
    date = nextDate(date);
  }
  return total;
}

/** Момент, когда истечёт `ms` рабочего времени, начиная с `start`. */
export function addBusinessMs(
  start: Date,
  ms: number,
  timeZone: string,
  isWorking: WorkingDayFn,
): Date {
  let remaining = ms;
  let cursor = start.getTime();
  let date = localDate(start, timeZone);
  for (let guard = 0; guard < 3700; guard++) {
    const end = localMidnight(nextDate(date), timeZone);
    if (isWorking(date)) {
      const available = end - cursor;
      if (remaining <= available) return new Date(cursor + remaining);
      remaining -= available;
    }
    date = nextDate(date);
    cursor = localMidnight(date, timeZone);
  }
  throw new Error('Рабочий календарь не содержит рабочих дней');
}

/** Срок: N рабочих дней от момента отправки. */
export function addBusinessDays(
  start: Date,
  days: number,
  timeZone: string,
  isWorking: WorkingDayFn,
): Date {
  return addBusinessMs(start, days * DAY_MS, timeZone, isWorking);
}
