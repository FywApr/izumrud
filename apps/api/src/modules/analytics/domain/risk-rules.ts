import { formatPercent, percent } from './client-metrics.js';

/**
 * Правила зоны риска ТЗ 2.4.2, добавленные фазой B7 (чистые функции). Включаются настройками
 * организации (по умолчанию выключены — Q-ADM-02, ADR-051).
 */

export interface AttendanceCounts {
  /** Отметки «Присутствовал» на проведённых занятиях окна. */
  present: number;
  /**
   * Все отметки на проведённых занятиях окна. Праздники и занятия, отменённые школой, в знаменатель
   * не входят (отбираются при выборке: статус занятия SCHEDULED, не праздничная дата).
   */
  total: number;
}

/** «Посещаемость ниже порога»: только при наличии проведённых занятий; строго ниже порога. */
export function isLowAttendance(counts: AttendanceCounts, thresholdPercent: number): boolean {
  if (counts.total <= 0) return false;
  return counts.present * 100 < thresholdPercent * counts.total;
}

export function lowAttendanceDetail(counts: AttendanceCounts, windowDays: number): string {
  const p = formatPercent(percent(counts.present, counts.total));
  return `${p} % (${counts.present} из ${counts.total}) за ${windowDays} дн.`;
}
