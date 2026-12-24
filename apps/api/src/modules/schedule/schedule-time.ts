/**
 * Время и шаблон расписания (ТЗ 2.1.20, 2.1.22) — чистые функции без БД.
 * Дата и минуты занятия — в зоне филиала; моменты `startsAt/endsAt` — UTC.
 * Интервалы полуоткрытые [начало, конец): занятия, где одно заканчивается в момент начала
 * другого, не конфликтуют.
 */
import type { FeedbackIndicator, LessonDisplayStatus, LessonStatus } from '@izumrud/shared';
import { localDate, localMidnight } from '../tasks/business-calendar.js';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** Максимальный диапазон календаря и табеля в одном запросе, дней. */
export const MAX_RANGE_DAYS = 93;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function toMinute(time: string): number {
  if (!TIME_RE.test(time)) throw new Error(`Некорректное время: ${time}`);
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

export function clock(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** День недели ISO: 1 — понедельник … 7 — воскресенье. */
export function isoDayOfWeek(date: string): number {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dow === 0 ? 7 : dow;
}

export function* eachDate(from: string, to: string): Generator<string> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

/** Момент UTC начала минуты `minute` локальной даты `date` в зоне `timeZone`. */
export function instantOf(date: string, minute: number, timeZone: string): Date {
  return new Date(localMidnight(date, timeZone) + minute * MINUTE_MS);
}

export function todayIn(timeZone: string, now = new Date()): string {
  return localDate(now, timeZone);
}

/** Пересечение полуоткрытых интервалов [aStart, aEnd) и [bStart, bEnd). */
export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

// ---------------------------------------------------------------------------
// График доступности зала (модуль «Филиалы»)
// ---------------------------------------------------------------------------
export interface WeeklyInterval {
  from: string;
  to: string;
}
export type Availability = { dayOfWeek: number; intervals: WeeklyInterval[] }[] | null;

export type AvailabilityCheck =
  | { status: 'INSIDE' }
  | { status: 'OUTSIDE'; reason: string }
  /** График не задан: доступность не подтверждена (зал не считается доступным круглосуточно). */
  | { status: 'UNKNOWN' };

const toMin = (t: string) => (t === '24:00' ? 1440 : toMinute(t));

export function checkAvailability(
  availability: Availability,
  dayOfWeek: number,
  startMinute: number,
  endMinute: number,
): AvailabilityCheck {
  if (!availability) return { status: 'UNKNOWN' };
  const day = availability.find((d) => d.dayOfWeek === dayOfWeek);
  const fits = (day?.intervals ?? []).some(
    (i) => toMin(i.from) <= startMinute && endMinute <= toMin(i.to),
  );
  return fits
    ? { status: 'INSIDE' }
    : {
        status: 'OUTSIDE',
        reason: `Время ${clock(startMinute)}–${clock(endMinute)} вне графика доступности зала`,
      };
}

/** Зал используется в дату (период использования из характеристики филиала). */
export function hallUsableOn(
  hall: { usedFrom: string | null; usedTo: string | null; status: string },
  date: string,
): boolean {
  if (hall.usedFrom && date < hall.usedFrom) return false;
  if (hall.usedTo && date > hall.usedTo) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Регулярный шаблон → конкретные занятия
// ---------------------------------------------------------------------------
export interface TemplateSlot {
  id: string;
  groupId: string;
  branchId: string;
  hallId: string;
  coachId: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  /** Даты действия версии шаблона (включительно). */
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: Date;
}

export interface PlannedLesson {
  slotId: string;
  groupId: string;
  branchId: string;
  hallId: string;
  coachId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  startsAt: Date;
  endsAt: Date;
}

export function slotActiveOn(slot: TemplateSlot, date: string): boolean {
  return (
    isoDayOfWeek(date) === slot.dayOfWeek &&
    slot.effectiveFrom <= date &&
    (slot.effectiveTo === null || date <= slot.effectiveTo)
  );
}

/**
 * Занятия по версиям шаблона за [from, to]. Не формируются занятия, начинающиеся раньше `floor`
 * (запуск модуля в филиале) и раньше создания версии шаблона: прошлое задним числом не создаётся.
 */
export function planLessons(
  slots: readonly TemplateSlot[],
  from: string,
  to: string,
  timeZone: string,
  floor: Date,
): PlannedLesson[] {
  const result: PlannedLesson[] = [];
  for (const date of eachDate(from, to)) {
    for (const slot of slots) {
      if (!slotActiveOn(slot, date)) continue;
      const startsAt = instantOf(date, slot.startMinute, timeZone);
      if (startsAt < floor || startsAt < slot.createdAt) continue;
      result.push({
        slotId: slot.id,
        groupId: slot.groupId,
        branchId: slot.branchId,
        hallId: slot.hallId,
        coachId: slot.coachId,
        date,
        startMinute: slot.startMinute,
        endMinute: slot.endMinute,
        startsAt,
        endsAt: instantOf(date, slot.endMinute, timeZone),
      });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Статусы для отображения
// ---------------------------------------------------------------------------
/**
 * Единственное место, где занятие становится «Проведено» (ADR-088). Прошедшее занятие — «Проведено»
 * только если ожидаются дети и отмечены все; без счётчиков отметок (null) факт проведения не
 * подтверждён — «Ожидает отметки». Занятие без ожидаемых детей — «Нет записанных детей».
 */
export function displayStatus(
  status: LessonStatus,
  endsAt: Date,
  now = new Date(),
  attendance: { marked: number; expected: number } | null = null,
): LessonDisplayStatus {
  if (status !== 'SCHEDULED' || endsAt > now) return status;
  if (!attendance) return 'AWAITING_MARKS';
  if (attendance.expected === 0) return 'NO_ROSTER';
  return attendance.marked >= attendance.expected ? 'HELD' : 'AWAITING_MARKS';
}

/**
 * Индикатор обратной связи после пробного (ТЗ 2.1.21): прочерк — не заполнена,
 * галочка — заполнена, восклицательный знак — просрочена (не заполнена за `overdueHours`
 * после окончания занятия).
 */
export function feedbackIndicator(
  filled: boolean,
  lessonEndsAt: Date,
  overdueHours: number,
  now = new Date(),
): FeedbackIndicator {
  if (filled) return 'FILLED';
  return now.getTime() - lessonEndsAt.getTime() >= overdueHours * HOUR_MS ? 'OVERDUE' : 'NONE';
}

/** Момент «конца дня» занятия для контроля посещаемости (ЧЧ:ММ в зоне филиала). */
export function attendanceDueAt(date: string, dueTime: string, timeZone: string): Date {
  return instantOf(date, toMinute(dueTime) + 1, timeZone);
}
