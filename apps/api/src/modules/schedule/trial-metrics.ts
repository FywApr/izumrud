/**
 * Метрики пробных занятий (ТЗ 2.1.27, 2.5.7) — чистые функции.
 *  - записи, уникальные дети и состоявшиеся занятия считаются раздельно;
 *  - конверсия = дети с первой платной продажей (FIRST_SALE) в окне после посещённого пробного /
 *    уникальные дети с посещённым пробным в периоде;
 *  - повторные пробные: ребёнок учитывается один раз, от первого посещённого пробного периода;
 *  - продажа раньше пробного не засчитывается; классификация FIRST_SALE исключает детей, у которых
 *    уже был платный абонемент (старая продажа не становится новой из-за пробного).
 * Окно атрибуции — техническая настройка организации, не согласованное бизнес-правило (Q-GS7).
 */
import type { TrialMetrics, TrialStatus } from '@izumrud/shared';
import { addDays } from './schedule-time.js';

export interface TrialFact {
  bookingId: string;
  childId: string;
  lessonId: string;
  status: TrialStatus;
  lessonDate: string;
  /** Занятие состоялось: не отменено/не перенесено и уже закончилось. */
  lessonHeld: boolean;
}

/** Даты (YYYY-MM-DD) продаж FIRST_SALE по ребёнку. */
export type FirstSales = ReadonlyMap<string, readonly string[]>;

export function trialMetrics(
  facts: readonly TrialFact[],
  firstSales: FirstSales,
  windowDays: number,
): TrialMetrics {
  const active = facts.filter((f) => f.status !== 'CANCELLED');
  const attended = active.filter((f) => f.status === 'ATTENDED');
  const firstAttended = new Map<string, string>();
  for (const f of attended) {
    const prev = firstAttended.get(f.childId);
    if (!prev || f.lessonDate < prev) firstAttended.set(f.childId, f.lessonDate);
  }
  let converted = 0;
  for (const [childId, trialDate] of firstAttended) {
    const limit = addDays(trialDate, windowDays);
    const sold = (firstSales.get(childId) ?? []).some((d) => d >= trialDate && d <= limit);
    if (sold) converted++;
  }
  return {
    bookings: active.length,
    bookedChildren: new Set(active.map((f) => f.childId)).size,
    heldLessons: new Set(active.filter((f) => f.lessonHeld).map((f) => f.lessonId)).size,
    attended: attended.length,
    noShow: active.filter((f) => f.status === 'NO_SHOW').length,
    firstSales: converted,
    conversion:
      firstAttended.size === 0 ? null : Math.round((converted / firstAttended.size) * 1000) / 10,
  };
}

/** Возрастная категория на дату пробного (разрез 2.1.27). */
export function ageCategory(birthDate: string, onDate: string): string {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  if (age < 6) return 'до 6 лет';
  if (age < 9) return '6–8 лет';
  if (age < 12) return '9–11 лет';
  return '12 лет и старше';
}
