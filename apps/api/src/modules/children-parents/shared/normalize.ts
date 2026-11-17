import { DEFAULT_TIME_ZONE } from '@izumrud/shared';

/** Обрезка пробелов и схлопывание повторных пробелов в ФИО. */
export function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function cleanOptional(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  return cleaned.length > 0 ? cleaned : null;
}

/** Нормализация для поиска: нижний регистр, ё→е. */
export function normalizeSearch(value: string): string {
  return value.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

export function buildSearchName(
  lastName: string,
  firstName: string,
  middleName?: string | null,
): string {
  return normalizeSearch([lastName, firstName, middleName ?? ''].join(' '));
}

export function fullName(person: {
  lastName: string;
  firstName: string;
  middleName: string | null;
}): string {
  return [person.lastName, person.firstName, person.middleName].filter(Boolean).join(' ');
}

/**
 * Нормализация телефона к виду +<цифры>. Казахстанский формат 8XXXXXXXXXX → +7XXXXXXXXXX.
 * Возвращает null, если номер не похож на телефон (10–15 цифр).
 */
export function normalizePhone(value: string): string | null {
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  if (digits.length === 10) digits = `7${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return `+${digits}`;
}

/** Цифры для поиска по фрагменту телефона (8 в начале трактуется как 7). */
export function phoneSearchDigits(value: string): string | null {
  let digits = value.replace(/\D/g, '');
  if (digits.length < 4) return null;
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  return digits;
}

/** Текущая дата (YYYY-MM-DD) в зоне сети — возраст и сроки документов считаются по ней. */
export function todayIso(timeZone = DEFAULT_TIME_ZONE, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Дата `YYYY-MM-DD` как полночь UTC (так Prisma хранит @db.Date). */
export function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function ageOn(birthDate: string, today: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

function shiftYears(isoDate: string, years: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  // 29 февраля → 28 февраля в невисокосный год.
  const target = new Date(Date.UTC(y - years, m - 1, d));
  if (target.getUTCMonth() !== m - 1) target.setUTCDate(0);
  return target.toISOString().slice(0, 10);
}

/** Диапазон дат рождения для возраста [ageFrom, ageTo] полных лет на дату today. */
export function birthDateRangeForAge(
  today: string,
  ageFrom?: number,
  ageTo?: number,
): { gte?: Date; lte?: Date } {
  const range: { gte?: Date; lte?: Date } = {};
  if (ageFrom !== undefined) range.lte = parseDateOnly(shiftYears(today, ageFrom));
  if (ageTo !== undefined) {
    const latest = new Date(parseDateOnly(shiftYears(today, ageTo + 1)).getTime() + 86_400_000);
    range.gte = latest;
  }
  return range;
}
