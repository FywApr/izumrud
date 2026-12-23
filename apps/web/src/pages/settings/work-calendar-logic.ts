/** Проверка календарной даты ГГГГ-ММ-ДД (без перехода 31 февраля в март). */
export function isRealIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

/** Индекс дня недели, пн = 0 … вс = 6 (без часовых поясов — дата календарная). */
export function weekdayIndex(iso: string): number {
  return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Рабочий ли день по обычному графику пн–пт. */
export function isDefaultWorkingDay(iso: string): boolean {
  return weekdayIndex(iso) < 5;
}
