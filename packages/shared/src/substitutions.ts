import type { Paginated } from './api.js';

/**
 * Контракты «Замены тренеров» (ТЗ 2.3.5). Только безопасные типы и константы.
 * Денежные суммы замены не хранятся и не рассчитываются: формула не утверждена (Q-PAY-04).
 */

/** Хранимые статусы. «Проведена, ожидает подтверждения» — вычисляемый (`displayStatus`). */
export const SUBSTITUTION_STATUSES = ['PENDING', 'CONFIRMED', 'CANCELLED'] as const;
export type SubstitutionStatus = (typeof SUBSTITUTION_STATUSES)[number];

export const SUBSTITUTION_DISPLAY_STATUSES = [
  'PENDING',
  'HELD_AWAITING_CONFIRMATION',
  'CONFIRMED',
  'CANCELLED',
] as const;
export type SubstitutionDisplayStatus = (typeof SUBSTITUTION_DISPLAY_STATUSES)[number];

export const SUBSTITUTION_DISPLAY_LABELS: Record<SubstitutionDisplayStatus, string> = {
  PENDING: 'Ожидает подтверждения',
  HELD_AWAITING_CONFIRMATION: 'Проведена, ожидает подтверждения',
  CONFIRMED: 'Подтверждена',
  CANCELLED: 'Отменена',
};

export const SUBSTITUTION_EVENT_ACTIONS = [
  'created',
  'substitute_confirmed',
  'methodist_confirmed',
  'confirmed',
  'cancelled',
] as const;
export type SubstitutionEventAction = (typeof SUBSTITUTION_EVENT_ACTIONS)[number];

export interface SubstitutionCoachRef {
  id: string;
  fullName: string;
}

export interface SubstitutionConfirmation {
  confirmed: boolean;
  at: string | null;
}

export interface SubstitutionView {
  id: string;
  organizationId: string;
  branchId: string;
  branchName: string;
  lessonId: string;
  /** Дата занятия (YYYY-MM-DD, зона филиала) и время ЧЧ:ММ. */
  date: string;
  startTime: string;
  endTime: string;
  groupId: string | null;
  groupName: string | null;
  lessonTitle: string;
  replacedCoach: SubstitutionCoachRef;
  substituteCoach: SubstitutionCoachRef;
  basis: string;
  status: SubstitutionStatus;
  displayStatus: SubstitutionDisplayStatus;
  displayStatusLabel: string;
  lessonHeld: boolean;
  attendanceMarked: boolean;
  substituteConfirmation: SubstitutionConfirmation;
  methodistConfirmation: SubstitutionConfirmation;
  confirmedAt: string | null;
  /** Замена подтверждена обоими и может учитываться в зарплате (сумма — Q-PAY-04, не рассчитывается). */
  eligibleForPayroll: boolean;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  /** Доступные текущему пользователю действия. */
  actions: { confirmAsSubstitute: boolean; confirmAsMethodist: boolean; cancel: boolean };
}

/** Список замен: стандартный конверт проекта `{ items, meta }` с точным `meta.total`. */
export type SubstitutionListResponse = Paginated<SubstitutionView>;

export interface SubstitutionEventView {
  id: string;
  action: SubstitutionEventAction;
  fromStatus: SubstitutionStatus | null;
  toStatus: SubstitutionStatus | null;
  reason: string | null;
  actorId: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface SubstitutionDetail extends SubstitutionView {
  events: SubstitutionEventView[];
}

/** Подтверждённая замена для расчёта зарплаты (B8): без денег, одна запись на занятие. */
export interface PayrollSubstitutionRow {
  substitutionId: string;
  lessonId: string;
  organizationId: string;
  branchId: string;
  date: string;
  replacedCoachId: string;
  substituteCoachId: string;
  confirmedAt: string;
}
