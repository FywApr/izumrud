/** 1-е число следующего месяца от даты ГГГГ-ММ-ДД. */
export function nextMonthStart(today: string): string {
  const [y, mo] = today.split('-').map(Number) as [number, number];
  const next = mo === 12 ? [y + 1, 1] : [y, mo + 1];
  return `${next[0]}-${String(next[1]).padStart(2, '0')}-01`;
}

/** Дата — 1-е число месяца не раньше 1-го числа следующего месяца. */
export function isValidFutureMonthStart(date: string, today: string): boolean {
  return /^\d{4}-\d{2}-01$/.test(date) && date >= nextMonthStart(today);
}
