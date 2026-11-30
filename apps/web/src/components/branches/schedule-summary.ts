import { WEEKDAY_SHORT, WEEKDAYS, type WeeklySchedule } from '@izumrud/shared';

/** Краткая запись графика: «Пн–Пт 09:00–21:00; Сб 10:00–14:00». */
export function scheduleSummary(schedule: WeeklySchedule | null, empty: string): string {
  if (!schedule) return empty;
  const parts: { d: number; text: string }[] = [];
  for (const d of WEEKDAYS) {
    const day = schedule.find((x) => x.dayOfWeek === d);
    if (day && day.intervals.length > 0)
      parts.push({ d, text: day.intervals.map((i) => `${i.from}–${i.to}`).join(', ') });
  }
  if (parts.length === 0) return empty;
  // Склеиваем подряд идущие дни с одинаковыми интервалами.
  const groups: { from: number; to: number; text: string }[] = [];
  for (const p of parts) {
    const last = groups.at(-1);
    if (last && last.text === p.text && last.to === p.d - 1) last.to = p.d;
    else groups.push({ from: p.d, to: p.d, text: p.text });
  }
  return groups
    .map((g) =>
      g.from === g.to
        ? `${WEEKDAY_SHORT[g.from]} ${g.text}`
        : `${WEEKDAY_SHORT[g.from]}–${WEEKDAY_SHORT[g.to]} ${g.text}`,
    )
    .join('; ');
}
