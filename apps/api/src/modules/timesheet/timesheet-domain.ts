export interface WeeklyDay {
  dayOfWeek: number;
  intervals: { from: string; to: string }[];
}
export interface ScheduleRow {
  validFrom: string;
  validTo: string | null;
  weeklyPattern: WeeklyDay[];
}

/** ISO-день недели (1 = понедельник … 7 = воскресенье) для даты `YYYY-MM-DD`. */
export function isoWeekday(dateIso: string): number {
  const d = new Date(`${dateIso}T00:00:00.000Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Действующий на дату график (последний по `validFrom`); null — графика нет. */
export function scheduleOn(rows: readonly ScheduleRow[], dateIso: string): ScheduleRow | null {
  const matching = rows
    .filter((r) => r.validFrom <= dateIso && (r.validTo === null || r.validTo >= dateIso))
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1));
  return matching[0] ?? null;
}

/** План на дату: интервалы и минуты; null — график сотрудника на эту дату не задан (план не придумываем). */
export function plannedOn(
  rows: readonly ScheduleRow[],
  dateIso: string,
): { intervals: { from: string; to: string }[]; minutes: number } | null {
  const s = scheduleOn(rows, dateIso);
  if (!s) return null;
  const day = s.weeklyPattern.find((d) => d.dayOfWeek === isoWeekday(dateIso));
  const intervals = day?.intervals ?? [];
  return {
    intervals,
    minutes: intervals.reduce((t, i) => t + (minutesOf(i.to) - minutesOf(i.from)), 0),
  };
}

export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export function durationMinutes(startedAt: Date, endedAt: Date | null): number | null {
  return endedAt ? Math.floor((endedAt.getTime() - startedAt.getTime()) / 60_000) : null;
}
