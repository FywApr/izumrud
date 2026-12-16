import type {
  ClientCareSettingsView,
  ClientWorkEventType,
  ClientWorkPriority,
  MyBaseSection,
} from '@izumrud/shared';

/**
 * Чистые правила «Моей базы» (ТЗ 2.4.2, фаза B10): даты плановой заботы, позитивных поводов и ключи
 * дедупликации. Даты — строки ГГГГ-ММ-ДД (календарь сети, Asia/Almaty). Без доступа к БД.
 */

/**
 * Окно генерации, дней: событие создаётся, если его дата не позже сегодня и не раньше сегодня − окно.
 * Техническое решение: пропуск ежедневного запуска (сбой) не теряет события, а первый запуск не
 * создаёт «лавину» по историческим датам (как окно CRM-моста B12).
 */
export const GENERATION_LOOKBACK_DAYS = 7;

export const DEFAULT_CARE_SETTINGS: Omit<ClientCareSettingsView, 'organizationId'> = {
  day3Enabled: true,
  day3Day: 3,
  week2Enabled: true,
  week2Day: 8,
  beforeRenewalEnabled: true,
  beforeRenewalDays: 7,
  paymentReminderEnabled: true,
  paymentReminderDays: 3,
  quarterlyEnabled: true,
  npsPositiveThreshold: 9,
};

const DAY_MS = 86_400_000;

function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

export function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return iso(new Date(toUtc(date).getTime() + days * DAY_MS));
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Дата того же «месяц-день» в году `year`. 29 февраля в невисокосный год → 28 февраля
 * (повод не теряется и не переносится в март).
 */
export function sameDayInYear(date: string, year: number): string {
  const month = date.slice(5, 7);
  let day = date.slice(8, 10);
  if (month === '02' && day === '29' && !isLeapYear(year)) day = '28';
  return `${String(year).padStart(4, '0')}-${month}-${day}`;
}

/** Дата в окне [сегодня − lookback, сегодня]. */
export function inWindow(
  date: string,
  today: string,
  lookback = GENERATION_LOOKBACK_DAYS,
): boolean {
  return date <= today && date >= addDays(today, -lookback);
}

export interface Anniversary {
  /** Дата повода в календаре. */
  date: string;
  /** Полных лет (возраст ребёнка / лет обучения). */
  years: number;
}

/**
 * Годовщина даты `origin`, попадающая в окно генерации (учитывает переход через Новый год:
 * 30.12 при сегодня 03.01 — повод прошлого года). Годовщина 0 (сама дата) не повод.
 */
export function anniversaryInWindow(
  origin: string,
  today: string,
  lookback = GENERATION_LOOKBACK_DAYS,
): Anniversary | null {
  const year = Number(today.slice(0, 4));
  const originYear = Number(origin.slice(0, 4));
  for (const y of [year, year - 1]) {
    const years = y - originYear;
    if (years < 1) continue;
    const date = sameDayInYear(origin, y);
    if (inWindow(date, today, lookback)) return { date, years };
  }
  return null;
}

export interface CareDate {
  occasionOn: string;
  dueOn: string;
}

/** «День N обучения»: день 1 — дата начала первой основной услуги. Срок — тот же день. */
export function careDay3(trainingStart: string, day: number): CareDate {
  const d = addDays(trainingStart, day - 1);
  return { occasionOn: d, dueOn: d };
}

/** «2-я неделя обучения» (дни 8–14): контакт с выбранного дня, срок — 14-й день. */
export function careWeek2(trainingStart: string, day: number): CareDate {
  return { occasionOn: addDays(trainingStart, day - 1), dueOn: addDays(trainingStart, 13) };
}

/** «Перед первым продлением»: за N дней до плановой даты окончания первой основной услуги; срок — эта дата. */
export function careBeforeRenewal(firstPlannedEnd: string, daysBefore: number): CareDate {
  return { occasionOn: addDays(firstPlannedEnd, -daysBefore), dueOn: firstPlannedEnd };
}

export function nextMonthStart(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m === 12
    ? `${y + 1}-01-01`
    : `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-01`;
}

/**
 * «Напоминание об оплате за N дней до начала месяца» (ТЗ: за 3 дня). Период — следующий месяц;
 * срок — последний день текущего месяца. Создаётся с даты напоминания до конца месяца.
 */
export function carePaymentReminder(
  today: string,
  daysBefore: number,
): (CareDate & { period: string; monthStart: string }) | null {
  const monthStart = nextMonthStart(today);
  const occasionOn = addDays(monthStart, -daysBefore);
  const dueOn = addDays(monthStart, -1);
  if (today < occasionOn || today > dueOn) return null;
  return { occasionOn, dueOn, period: monthStart.slice(0, 7), monthStart };
}

export function quarterKey(date: string): string {
  const q = Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1;
  return `${date.slice(0, 4)}-Q${q}`;
}

export function quarterStart(date: string): string {
  const q = Math.floor((Number(date.slice(5, 7)) - 1) / 3);
  return `${date.slice(0, 4)}-${String(q * 3 + 1).padStart(2, '0')}-01`;
}

export function quarterEnd(date: string): string {
  const q = Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1;
  const lastMonth = `${date.slice(0, 4)}-${String(q * 3).padStart(2, '0')}-01`;
  return addDays(nextMonthStart(lastMonth), -1);
}

/** Плановый контакт раз в квартал: с сегодняшнего дня до конца квартала. */
export function careQuarterly(today: string): CareDate & { period: string } {
  return { occasionOn: today, dueOn: quarterEnd(today), period: quarterKey(today) };
}

/** Месяц, «без пропусков» по которому оценивается в окне после его окончания (повод — 1-е число). */
export function completedMonthInWindow(
  today: string,
  lookback = GENERATION_LOOKBACK_DAYS,
): { from: string; to: string; period: string; occasionOn: string } | null {
  const occasionOn = `${today.slice(0, 7)}-01`;
  if (!inWindow(occasionOn, today, lookback)) return null;
  const to = addDays(occasionOn, -1);
  const from = `${to.slice(0, 7)}-01`;
  return { from, to, period: from.slice(0, 7), occasionOn };
}

/**
 * «Месяц без пропусков»: были отметки на проведённых занятиях, хотя бы одно посещение и ни одной
 * отметки «Не пришёл» (пропуск — только ABSENT, как правило зоны риска CONSECUTIVE_ABSENCES).
 */
export function isMonthWithoutAbsences(counts: { present: number; absent: number }): boolean {
  return counts.present > 0 && counts.absent === 0;
}

export function isGoodNps(score: number, threshold: number | null): boolean {
  return threshold !== null && score >= threshold;
}

/** Ключ дедупликации события: ребёнок + вид + период (UNIQUE `client_work_events.dedupe_key`). */
export function eventDedupeKey(type: ClientWorkEventType, childId: string, period: string): string {
  const key = `cw:${type}:${childId}:${period}`;
  if (key.length > 120) throw new Error('dedupe key too long');
  return key;
}

export function sectionPriority(section: MyBaseSection): ClientWorkPriority {
  if (section === 'RISK' || section === 'FOLLOW_UP') return 'HIGH';
  if (section === 'CARE') return 'NORMAL';
  return 'LOW';
}

export function yearsWord(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'год';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'года';
  return 'лет';
}
