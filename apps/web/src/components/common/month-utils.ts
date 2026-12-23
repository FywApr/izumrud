const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });

/** Названия месяцев по-русски в именительном падеже («январь»…«декабрь»). */
export const RU_MONTHS: readonly string[] = Array.from({ length: 12 }, (_, i) =>
  monthFormat.format(new Date(Date.UTC(2026, i, 1))),
);

/** ГГГГ-ММ → «декабрь 2026». */
export function formatMonthRu(value: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?$/.exec(value);
  return m ? `${RU_MONTHS[Number(m[2]) - 1]} ${m[1]}` : value;
}
