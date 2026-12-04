/** Даты календаря (YYYY-MM-DD) — без часовых сдвигов браузера. */
export function addDaysIso(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function isoDow(date: string): number {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** Понедельник недели, в которую входит дата. */
export function weekStart(date: string): string {
  return addDaysIso(date, 1 - isoDow(date));
}

export function clockOf(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** «Пн, 07.12» */
export function shortDate(date: string, days: readonly string[]): string {
  const [, m, d] = date.split('-');
  return `${days[isoDow(date)]}, ${d}.${m}`;
}

/** «07.12.2026» */
export function ruDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}.${m}.${y}`;
}
