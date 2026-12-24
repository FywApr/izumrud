import {
  PERMISSIONS,
  type LeaveReasonMismatch,
  type LifecycleEvent,
  type LifecycleEventType,
  type PageMeta,
  type PermissionCode,
} from '@izumrud/shared';

/**
 * Право, при котором событие типа видно в ленте (поверх children.lifecycle.read в области ребёнка).
 * Соответствует правам, которыми эти же данные уже открываются в своих модулях.
 */
export const LIFECYCLE_TYPE_PERMISSION: Record<LifecycleEventType, PermissionCode> = {
  CHILD_CREATED: PERMISSIONS.CHILDREN_READ,
  STATUS_CHANGED: PERMISSIONS.CHILDREN_READ,
  RESPONSIBLE_ASSIGNED: PERMISSIONS.CHILDREN_READ,
  RESPONSIBLE_ENDED: PERMISSIONS.CHILDREN_READ,
  TRIAL_BOOKED: PERMISSIONS.TRIALS_READ,
  TRIAL_RESULT: PERMISSIONS.TRIALS_READ,
  TRIAL_FEEDBACK: PERMISSIONS.TRIALS_READ,
  SERVICE_SOLD: PERMISSIONS.SERVICES_READ,
  SERVICE_ENDED: PERMISSIONS.SERVICES_READ,
  SERVICE_TRANSFER: PERMISSIONS.SERVICES_READ,
  EXPULSION: PERMISSIONS.SERVICES_READ,
  LEAVE_REASON: PERMISSIONS.CHILDREN_LIFECYCLE_READ,
  // Факт оплаты/долга виден в ленте; суммы — только при finance.read (см. сервис).
  PAYMENT: PERMISSIONS.CHILDREN_LIFECYCLE_READ,
  DEBT_MONTH_END: PERMISSIONS.CHILDREN_LIFECYCLE_READ,
  VACATION_RECALC: PERMISSIONS.FINANCE_READ,
  ATTENDANCE_MONTH: PERMISSIONS.ATTENDANCE_READ,
  WORK_STATUS: PERMISSIONS.CHILDREN_READ,
  CONTACT: PERMISSIONS.CHILDREN_READ,
  RANK_ASSIGNED: PERMISSIONS.CHILDREN_READ,
  CRM_ACTION: PERMISSIONS.CLIENT_WORK_MANAGE,
  RECALCULATION: PERMISSIONS.FINANCE_READ,
  // Изменения карточки читают те, кому открыта вкладка «История» (children.history.read).
  CARD_CHANGED: PERMISSIONS.CHILDREN_HISTORY_READ,
};

export type MarkStatus = 'PRESENT' | 'ABSENT' | 'SICK' | 'VACATION' | 'NOT_ADMITTED';

export interface MarkFact {
  /** Дата занятия YYYY-MM-DD (в зоне филиала). */
  date: string;
  startsAt: Date;
  status: MarkStatus;
}

export interface AttendanceMonth {
  month: string;
  present: number;
  missed: number;
  vacation: number;
  otherAbsences: number;
  longestMissedStreak: number;
}

/**
 * Агрегат посещаемости по месяцам. Пропуск — только ABSENT (как в правиле зоны риска
 * `CONSECUTIVE_ABSENCES`, client-work.service): болезнь, отпуск и «не допущен» не пропуск и
 * прерывают серию. Серия относится к месяцу, в котором началась.
 */
export function aggregateAttendance(marks: readonly MarkFact[]): AttendanceMonth[] {
  const sorted = [...marks].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const months = new Map<string, AttendanceMonth>();
  const month = (date: string) => {
    const key = `${date.slice(0, 7)}-01`;
    let row = months.get(key);
    if (!row) {
      row = {
        month: key,
        present: 0,
        missed: 0,
        vacation: 0,
        otherAbsences: 0,
        longestMissedStreak: 0,
      };
      months.set(key, row);
    }
    return row;
  };
  let streak = 0;
  let streakMonth: AttendanceMonth | null = null;
  const closeStreak = () => {
    if (streakMonth && streak > streakMonth.longestMissedStreak)
      streakMonth.longestMissedStreak = streak;
    streak = 0;
    streakMonth = null;
  };
  for (const m of sorted) {
    const row = month(m.date);
    if (m.status === 'ABSENT') {
      row.missed += 1;
      if (streak === 0) streakMonth = row;
      streak += 1;
      continue;
    }
    closeStreak();
    if (m.status === 'PRESENT') row.present += 1;
    else if (m.status === 'VACATION') row.vacation += 1;
    else row.otherAbsences += 1;
  }
  closeStreak();
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * Расхождение причин (ТЗ 2.4.1: «расхождение — сигнал руководителю»). Сравниваются только пункты
 * справочника: текст со слов родителя без пункта справочника автоматически не сравнивается (null).
 */
export function compareLeaveReasons(
  adminReasonId: string | null | undefined,
  parentReasonId: string | null | undefined,
): LeaveReasonMismatch {
  if (!adminReasonId || !parentReasonId) return null;
  return adminReasonId !== parentReasonId;
}

const TYPE_ORDER = new Map<string, number>(
  (Object.keys(LIFECYCLE_TYPE_PERMISSION) as LifecycleEventType[]).map((t, i) => [t, i]),
);

export function compareEvents(a: LifecycleEvent, b: LifecycleEvent): number {
  return (
    a.at.localeCompare(b.at) ||
    (TYPE_ORDER.get(a.type) ?? 0) - (TYPE_ORDER.get(b.type) ?? 0) ||
    a.id.localeCompare(b.id)
  );
}

export function paginateEvents(
  events: readonly LifecycleEvent[],
  order: 'asc' | 'desc',
  page: number,
  pageSize: number,
): { items: LifecycleEvent[]; meta: PageMeta } {
  const sorted = [...events].sort(compareEvents);
  if (order === 'desc') sorted.reverse();
  const total = sorted.length;
  return {
    items: sorted.slice((page - 1) * pageSize, page * pageSize),
    meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
  };
}

/** Момент для событий «по дате»: полночь UTC этой даты. */
export function dateAt(date: string): string {
  return `${date}T00:00:00.000Z`;
}
