/**
 * Тайм-трекер (ТЗ 2.5.6; этап 7, пакет K; ADR-073): базовый учёт рабочего времени.
 * Без геолокации, биометрии, штрафов, формул опозданий и влияния на зарплату.
 */

export const TIME_ENTRY_STATUSES = ['OPEN', 'CLOSED', 'CORRECTED'] as const;
export type TimeEntryStatus = (typeof TIME_ENTRY_STATUSES)[number];

export const TIME_ENTRY_STATUS_LABELS: Record<TimeEntryStatus, string> = {
  OPEN: 'Открыта',
  CLOSED: 'Закрыта',
  CORRECTED: 'Исправлена',
};

export const TIME_ENTRY_SOURCES = ['SELF', 'MANAGER'] as const;
export type TimeEntrySource = (typeof TIME_ENTRY_SOURCES)[number];

export interface TimeEntryCorrectionView {
  id: string;
  seq: number;
  prevStartedAt: string;
  prevEndedAt: string | null;
  newStartedAt: string;
  newEndedAt: string | null;
  reason: string;
  author: { id: string; fullName: string };
  createdAt: string;
}

export interface TimeEntryView {
  id: string;
  organizationId: string;
  branchId: string;
  employee: { id: string; fullName: string };
  /** Дата начала в часовом поясе филиала. */
  workDate: string;
  startedAt: string;
  endedAt: string | null;
  /** Фактическая длительность, минуты; для открытой записи — null. */
  durationMinutes: number | null;
  status: TimeEntryStatus;
  source: TimeEntrySource;
  createdReason: string | null;
  correctionsCount: number;
  createdAt: string;
}

/** Ответ `GET /timesheet/my`: открытая запись, последние записи и филиалы действующих назначений (для выбора филиала отметки). */
export interface MyTimesheetView {
  open: TimeEntryView | null;
  items: TimeEntryView[];
  branches: { id: string; name: string }[];
}

export interface TimeEntryDetailView extends TimeEntryView {
  corrections: TimeEntryCorrectionView[];
}

/** План/факт за день — только факты (разница не классифицируется). */
export interface TimesheetDayView {
  date: string;
  /** Плановые минуты по графику сотрудника; null — график не задан. */
  plannedMinutes: number | null;
  plannedIntervals: { from: string; to: string }[];
  actualMinutes: number;
  openEntry: boolean;
  entries: string[];
}

export interface TimesheetReportView {
  employee: { id: string; fullName: string };
  from: string;
  to: string;
  hasSchedule: boolean;
  plannedMinutes: number | null;
  actualMinutes: number;
  days: TimesheetDayView[];
}
