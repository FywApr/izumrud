/**
 * Модуль «Группы и залы»: реестр групп, расписание, посещаемость, пробные (ТЗ 2.1.18–2.1.27).
 * Только типы и константы — без Node-модулей.
 */
import type { PageMeta, Paginated } from './api.js';
import type { MedicalStatus } from './children.js';
import type { SalePaymentInput, SalePaymentResult } from './finance-sale-payment.js';
import type { ScheduleSlotView, TariffCategory, TrainingLevel } from './enrollments.js';

// ---------------------------------------------------------------------------
// Занятия
// ---------------------------------------------------------------------------
export const LESSON_KINDS = [
  'REGULAR',
  'TRIAL',
  'INDIVIDUAL',
  'ADDITIONAL',
  'PROGRAM_STAGING',
] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];
/** Разовые занятия (ТЗ 2.1.20): создаются вручную, не из шаблона. */
export const ONE_OFF_LESSON_KINDS = ['INDIVIDUAL', 'ADDITIONAL', 'PROGRAM_STAGING'] as const;
export type OneOffLessonKind = (typeof ONE_OFF_LESSON_KINDS)[number];
export const LESSON_KIND_LABELS: Record<LessonKind, string> = {
  REGULAR: 'Занятие группы',
  TRIAL: 'Пробное',
  INDIVIDUAL: 'Индивидуальное',
  ADDITIONAL: 'Дополнительное',
  PROGRAM_STAGING: 'Постановка программы',
};

export const LESSON_STATUSES = ['SCHEDULED', 'CANCELLED', 'HOLIDAY', 'RESCHEDULED'] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];
/**
 * Отображаемый статус (ТЗ 2.1.20; Доработки 17.12.2026, ПО1, ADR-088). Вычисляется, в БД не хранится:
 *  - HELD («Проведено») — прошедшее занятие, у которого отмечены все ожидаемые дети;
 *  - AWAITING_MARKS («Ожидает отметки») — прошедшее занятие, отметки не завершены;
 *  - NO_ROSTER («Нет записанных детей») — прошедшее занятие без ожидаемых детей (0 из 0 не «Проведено»).
 */
export type LessonDisplayStatus = LessonStatus | 'HELD' | 'AWAITING_MARKS' | 'NO_ROSTER';
export const LESSON_STATUS_LABELS: Record<LessonDisplayStatus, string> = {
  SCHEDULED: 'Запланировано',
  HELD: 'Проведено',
  AWAITING_MARKS: 'Ожидает отметки',
  NO_ROSTER: 'Нет записанных детей',
  CANCELLED: 'Отменено',
  HOLIDAY: 'Праздник',
  RESCHEDULED: 'Перенесено',
};

export const CANCEL_KINDS = ['SCHOOL', 'OTHER'] as const;
export type CancelKind = (typeof CANCEL_KINDS)[number];
export const CANCEL_KIND_LABELS: Record<CancelKind, string> = {
  SCHOOL: 'По вине школы',
  OTHER: 'Иная причина',
};

export type LessonOrigin = 'TRANSFER' | 'REPLACEMENT';
export const LESSON_ORIGIN_LABELS: Record<LessonOrigin, string> = {
  TRANSFER: 'Перенос',
  REPLACEMENT: 'Замена отменённого',
};

/** Время "HH:MM" в зоне филиала. */
export type ClockTime = string;

export interface LessonView {
  id: string;
  kind: LessonKind;
  status: LessonStatus;
  displayStatus: LessonDisplayStatus;
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  startsAt: string;
  endsAt: string;
  branch: { id: string; name: string; timeZone: string };
  hall: { id: string; name: string };
  coach: { id: string; fullName: string };
  group: { id: string; name: string } | null;
  /** Ребёнок индивидуального занятия; у пробного — дети из записей. */
  child: { id: string; fullName: string } | null;
  title: string | null;
  origin: LessonOrigin | null;
  originLessonId: string | null;
  replacementLessonId: string | null;
  cancelKind: CancelKind | null;
  cancelReason: string | null;
  fromTemplate: boolean;
  /** Отмечено / ожидается (null — занятие ещё не началось или отметки не ведутся). */
  attendance: { marked: number; expected: number } | null;
  trials: number;
  pendingTransfer: boolean;
}

export interface LessonEventView {
  id: string;
  action: string;
  fromStatus: LessonStatus | null;
  toStatus: LessonStatus | null;
  reason: string | null;
  data: unknown;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface LessonAbilities {
  manage: boolean;
  mark: boolean;
  correct: boolean;
  requestTransfer: boolean;
  approveTransfer: boolean;
  bookTrial: boolean;
  feedback: boolean;
}

export interface LessonDetail extends LessonView {
  comment: string | null;
  events: LessonEventView[];
  abilities: LessonAbilities;
  transferRequests: TransferRequestView[];
  /** Выполнение финансовых действий не производится: контракт для модуля «Финансы». */
  financeNote: string;
}

export interface ScheduleQuery {
  from: string;
  to: string;
  branchId?: string;
  hallId?: string;
  coachId?: string;
  groupId?: string;
  kind?: LessonKind;
  status?: LessonStatus;
  /** Только свои занятия (тренер). */
  mine?: boolean;
}

export interface ScheduleResponse {
  items: LessonView[];
  /** Диапазон дат, на который сформированы занятия (вне его — шаблон ещё не развёрнут). */
  generatedUntil: string | null;
  truncated: boolean;
}

export interface OneOffLessonInput {
  kind: OneOffLessonKind;
  branchId: string;
  hallId: string;
  coachId: string;
  groupId?: string | null;
  childId?: string | null;
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  title?: string | null;
  comment?: string | null;
}

export interface ConflictView {
  source: 'LESSON' | 'TEMPLATE' | 'RENTAL';
  resource: 'HALL' | 'COACH';
  lessonId: string | null;
  kind: LessonKind | null;
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  branch: string;
  hall: string;
  coach: string;
  group: string | null;
  reason: string;
}

export interface ConflictCheckResult {
  conflicts: ConflictView[];
  /** Предупреждения, не блокирующие сохранение (например, зал без графика доступности). */
  warnings: string[];
}

export interface CancelLessonInput {
  kind: CancelKind;
  reason: string;
}

export interface RescheduleInput {
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  hallId?: string | null;
  reason: string;
}

// ---------------------------------------------------------------------------
// Заявки на перенос (ТЗ 2.1.23, 2.3.4)
// ---------------------------------------------------------------------------
export const TRANSFER_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type TransferRequestStatus = (typeof TRANSFER_REQUEST_STATUSES)[number];
export const TRANSFER_REQUEST_STATUS_LABELS: Record<TransferRequestStatus, string> = {
  PENDING: 'На рассмотрении',
  APPROVED: 'Одобрена',
  REJECTED: 'Отклонена',
  CANCELLED: 'Отозвана',
};

export interface TransferRequestInput {
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  hallId?: string | null;
  reason: string;
}

export interface TransferRequestView {
  id: string;
  lessonId: string;
  lesson: { date: string; startTime: ClockTime; endTime: ClockTime; title: string };
  branch: { id: string; name: string };
  proposedDate: string;
  proposedStartTime: ClockTime;
  proposedEndTime: ClockTime;
  proposedHall: { id: string; name: string } | null;
  reason: string;
  status: TransferRequestStatus;
  requestedBy: { id: string; fullName: string } | null;
  decidedBy: { id: string; fullName: string } | null;
  decidedAt: string | null;
  decisionComment: string | null;
  resultLessonId: string | null;
  createdAt: string;
  canDecide: boolean;
}

// ---------------------------------------------------------------------------
// Праздники (ТЗ 2.2.1, 2.1.23)
// ---------------------------------------------------------------------------
export interface HolidayView {
  id: string;
  organizationId: string;
  date: string;
  name: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Посещаемость (ТЗ 2.1.21, 2.1.24)
// ---------------------------------------------------------------------------
export const ATTENDANCE_STATUSES = [
  'PRESENT',
  'ABSENT',
  'SICK',
  'VACATION',
  'NOT_ADMITTED',
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Присутствовал',
  ABSENT: 'Отсутствовал',
  SICK: 'Болел',
  VACATION: 'Отпуск',
  NOT_ADMITTED: 'Не допущен',
};
export const ATTENDANCE_STATUS_SHORT: Record<AttendanceStatus, string> = {
  PRESENT: 'Был',
  ABSENT: 'Н',
  SICK: 'Б',
  VACATION: 'О',
  NOT_ADMITTED: 'НД',
};

export type FeedbackIndicator = 'NONE' | 'FILLED' | 'OVERDUE';

export interface RosterRow {
  child: { id: string; fullName: string; code: string };
  /** SERVICE — по действующей услуге и выбранным дням; TRIAL — запись на пробное; INDIVIDUAL. */
  source: 'SERVICE' | 'TRIAL' | 'INDIVIDUAL';
  services: { id: string; tariffName: string; category: TariffCategory }[];
  /**
   * Время ребёнка внутри занятия группы (Замечания 30.11, 1.4): «с 17:30, 60 мин». null —
   * ребёнок занимается всё занятие (или строка не по услуге).
   */
  childTime: { startMinute: number; endMinute: number; durationMinutes: number } | null;
  medical: { status: MedicalStatus; validUntil: string | null };
  mark: {
    id: string;
    status: AttendanceStatus;
    comment: string | null;
    version: number;
    markedBy: string | null;
    markedAt: string;
    updatedAt: string;
    changes: number;
  } | null;
  trial: {
    bookingId: string;
    status: TrialStatus;
    feedback: FeedbackIndicator;
  } | null;
}

export interface LessonRoster {
  lesson: LessonView;
  rows: RosterRow[];
  /** Отметки не ведутся для отменённых, праздничных и перенесённых занятий. */
  markable: boolean;
  markableReason: string | null;
  canMark: boolean;
  canCorrect: boolean;
  /** Отметки прошлого дня меняются только с правом исправления и причиной. */
  requiresReason: boolean;
}

export interface AttendanceMarkInput {
  childId: string;
  status: AttendanceStatus;
  comment?: string | null;
  reason?: string | null;
  /** Ожидаемая версия отметки (защита от одновременной правки). */
  expectedVersion?: number | null;
}

export interface AttendanceChangeView {
  id: string;
  child: { id: string; fullName: string };
  lesson: { id: string; date: string; startTime: ClockTime; title: string };
  fromStatus: AttendanceStatus | null;
  toStatus: AttendanceStatus;
  fromComment: string | null;
  toComment: string | null;
  reason: string | null;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface TimesheetQuery {
  from: string;
  to: string;
  branchId?: string;
  groupId?: string;
  coachId?: string;
  childId?: string;
  page?: number;
  pageSize?: number;
}

/** Клетка табеля: отметка, ожидание отметки, отменённое или праздничное занятие (не пропуск). */
export type TimesheetCellStatus = AttendanceStatus | 'NOT_MARKED' | 'CANCELLED' | 'HOLIDAY';
export const TIMESHEET_STATUS_LABELS: Record<TimesheetCellStatus, string> = {
  ...ATTENDANCE_STATUS_LABELS,
  NOT_MARKED: 'Не отмечено',
  CANCELLED: 'Занятие отменено',
  HOLIDAY: 'Праздник',
};

export interface TimesheetRow {
  lessonId: string;
  date: string;
  startTime: ClockTime;
  branch: string;
  group: string | null;
  coach: string;
  kind: LessonKind;
  child: { id: string; fullName: string };
  status: TimesheetCellStatus;
  comment: string | null;
}

export interface TimesheetResponse extends Paginated<TimesheetRow> {
  summary: Record<TimesheetCellStatus, number>;
}

// ---------------------------------------------------------------------------
// Реестр и карточка группы (ТЗ 2.1.18, 2.1.19)
// ---------------------------------------------------------------------------
export interface GroupListQuery {
  search?: string;
  branchId?: string;
  coachId?: string;
  directionId?: string;
  level?: TrainingLevel;
  status?: 'ACTIVE' | 'ARCHIVED';
  sort?: 'name' | 'branch' | 'coach' | 'children' | 'free' | 'attendance';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface GroupListItem {
  id: string;
  name: string;
  branch: { id: string; name: string };
  direction: { id: string; name: string };
  level: TrainingLevel;
  additionalLevels: TrainingLevel[];
  coach: { id: string; fullName: string };
  hall: { id: string; name: string };
  slots: ScheduleSlotView[];
  /** Уникальные дети с действующими услугами в группе. */
  children: number;
  capacity: number;
  freePlaces: number;
  /** Средняя посещаемость за 30 дней; null — нет проведённых занятий с отметками. */
  attendanceRate: number | null;
  status: 'ACTIVE' | 'ARCHIVED';
  isCompetitive: boolean;
}

export interface GroupListResponse {
  items: GroupListItem[];
  meta: PageMeta;
  abilities: { create: boolean };
}

export interface GroupDetail extends GroupListItem {
  organizationId: string;
  /** Действующие записи (услуги); ребёнок с двумя услугами считается один раз в `children`. */
  activeServices: number;
  abilities: {
    manage: boolean;
    manageTariffs: boolean;
    readSchedule: boolean;
    readAttendance: boolean;
    bookTrial: boolean;
  };
}

export interface GroupChildRow {
  child: { id: string; fullName: string; code: string; birthDate: string };
  services: {
    id: string;
    tariffName: string;
    category: TariffCategory;
    startDate: string;
    plannedEndDate: string | null;
    days: { dayOfWeek: number; startTime: ClockTime; endTime: ClockTime }[];
  }[];
  enrolledOn: string;
  medical: { status: MedicalStatus; validUntil: string | null };
}

export interface GroupTariffRow {
  tariff: {
    id: string;
    name: string;
    category: TariffCategory;
    level: TrainingLevel | null;
    lessonsPerWeek: number | null;
    lessonDurationMinutes: number | null;
  };
  /** Автоматический подбор (ТЗ 2.1.19): null — совместим. */
  autoReason: string | null;
  override: GroupTariffOverrideView | null;
  available: boolean;
  /** Причина недоступности с учётом ручного исключения. */
  reason: string | null;
}

export type TariffOverrideMode = 'ALLOW' | 'EXCLUDE';
export const TARIFF_OVERRIDE_LABELS: Record<TariffOverrideMode, string> = {
  ALLOW: 'Разрешён вручную',
  EXCLUDE: 'Исключён вручную',
};

export interface GroupTariffOverrideView {
  id: string;
  tariffId: string;
  tariffName: string;
  mode: TariffOverrideMode;
  reason: string;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: { id: string; fullName: string } | null;
  revokeReason: string | null;
}

export interface GroupHistoryItem {
  id: string;
  action: string;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
  diff: unknown;
}

/** Последствия изменения расписания для действующих услуг (ТЗ 2.1.19). */
export interface SlotImpact {
  slot: ScheduleSlotView;
  services: {
    serviceId: string;
    child: { id: string; fullName: string };
    tariffName: string;
    /** Номера у услуги нет — идентификатор услуги; статус и начало (Замечания 30.11, раздел 2). */
    serviceStatus: 'ACTIVE' | 'ENDED';
    startDate: string;
    /** Выбранные дни услуги с временем ребёнка («Пн 17:30–18:30»). */
    days: {
      slotId: string;
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
      childStartMinute: number | null;
      childEndMinute: number | null;
    }[];
  }[];
  /** Число затронутых действующих услуг (= services.length). */
  total: number;
  futureLessons: number;
  blocked: boolean;
}

// ---------------------------------------------------------------------------
// Карточка зала (ТЗ 2.1.22)
// ---------------------------------------------------------------------------
export interface HallCard {
  id: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  branch: { id: string; name: string; timeZone: string };
  areaSqm: string | null;
  purpose: string | null;
  availability: { dayOfWeek: number; intervals: { from: string; to: string }[] }[] | null;
  groups: { id: string; name: string; coach: string; slots: ScheduleSlotView[] }[];
  /** Занятия периода (регулярные, разовые, отменённые). */
  lessons: LessonView[];
  period: { from: string; to: string };
  summary: {
    regular: number;
    oneOff: number;
    cancelled: number;
    occupiedHours: number;
    availableHours: number | null;
  };
  /** Занятия вне графика доступности зала. */
  outsideAvailability: LessonView[];
  /** Аренда пока не подключена (нет модели) — проверка аренды не выполняется. */
  rentalConnected: boolean;
}

// ---------------------------------------------------------------------------
// Пробные занятия (ТЗ 2.1.25–2.1.27)
// ---------------------------------------------------------------------------
export const TRIAL_STATUSES = ['BOOKED', 'ATTENDED', 'NO_SHOW', 'CANCELLED'] as const;
export type TrialStatus = (typeof TRIAL_STATUSES)[number];
export const TRIAL_STATUS_LABELS: Record<TrialStatus, string> = {
  BOOKED: 'Записан',
  ATTENDED: 'Посетил',
  NO_SHOW: 'Не пришёл',
  CANCELLED: 'Запись отменена',
};

export interface TrialBookingInput {
  childId: string;
  /** Пробное в занятии группы (существующее занятие календаря). */
  lessonId?: string | null;
  /** Или отдельное пробное занятие: тренер, зал, дата и время. */
  branchId?: string | null;
  coachId?: string | null;
  hallId?: string | null;
  date?: string | null;
  startTime?: ClockTime | null;
  endTime?: ClockTime | null;
  responsibleUserId?: string | null;
  comment?: string | null;
  /**
   * Тариф «Пробное» (Замечания 1.5). Если не указан и для филиала действует ровно один тариф
   * пробного с ценой — выбирается он; иначе запись отклоняется.
   */
  tariffId?: string | null;
  /** П2: ключ повтора формы (до 64 символов): повтор возвращает ту же запись. */
  requestKey?: string;
  /** П2: оплата в конце формы (необязательна — Q-FB17-08); только для платного пробного. */
  payment?: SalePaymentInput;
}

/** Ответ POST /trials: запись + результат оплаты (П2). */
export interface TrialBookingResult extends TrialBookingView {
  duplicate: boolean;
  paymentResult: SalePaymentResult;
}

export interface TrialBookingView {
  id: string;
  child: { id: string; fullName: string; code: string };
  branch: { id: string; name: string };
  lesson: LessonView;
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string };
  responsible: { id: string; fullName: string } | null;
  status: TrialStatus;
  attempt: number;
  comment: string | null;
  cancelReason: string | null;
  feedback: FeedbackIndicator;
  /** Тариф и снимок цены на момент записи (Замечания 1.5); null — запись до доработки. */
  tariff: { id: string; name: string } | null;
  price: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

/** Занятие группы, доступное для записи на пробное (Доработки 17.12.2026, Р1): без праздничных дней. */
export interface TrialSlot {
  lessonId: string;
  date: string;
  startTime: ClockTime;
  endTime: ClockTime;
  startsAt: string;
  group: { id: string; name: string };
  coach: { id: string; fullName: string };
  hall: { id: string; name: string };
  capacity: number;
  /** Ожидаемые дети на занятии (услуги + записи на пробное). */
  occupied: number;
  freeSeats: number;
}

/** Ближайшее подходящее занятие группы — подсказка даты начала абонемента (П3). */
export interface GroupNextLesson {
  groupId: string;
  /** null — в горизонте поиска подходящих занятий нет. */
  lesson: {
    lessonId: string;
    slotId: string | null;
    date: string;
    startTime: ClockTime;
    endTime: ClockTime;
    startsAt: string;
  } | null;
}

/** Пробное ребёнка для кнопки «Оформить абонемент» из пробного (П3). */
export interface ChildTrialItem {
  bookingId: string;
  status: TrialStatus;
  attempt: number;
  date: string;
  startsAt: string;
  lessonId: string;
  branch: { id: string; name: string };
  group: { id: string; name: string } | null;
  coach: { id: string; fullName: string };
  /** Обратная связь тренера: null — не заполнена. */
  feedback: {
    comment: string;
    recommendations: string | null;
    version: number;
    createdAt: string;
  } | null;
}

export interface TrialFeedbackInput {
  comment: string;
  recommendations?: string | null;
  /** Причина изменения уже заполненной формы. */
  reason?: string | null;
  expectedVersion?: number | null;
}

export interface TrialFeedbackView {
  bookingId: string;
  indicator: FeedbackIndicator;
  /** Срок, после которого обратная связь считается просроченной. */
  dueAt: string | null;
  feedback: {
    id: string;
    comment: string;
    recommendations: string | null;
    version: number;
    author: { id: string; fullName: string } | null;
    createdAt: string;
    updatedAt: string;
  } | null;
  revisions: {
    version: number;
    comment: string;
    recommendations: string | null;
    reason: string | null;
    author: { id: string; fullName: string } | null;
    createdAt: string;
  }[];
  canEdit: boolean;
}

export interface TrialAnalyticsQuery {
  from: string;
  to: string;
  branchId?: string;
  coachId?: string;
  groupId?: string;
  directionId?: string;
  responsibleUserId?: string;
}

export interface TrialMetrics {
  /** Записей на пробные (кроме отменённых). */
  bookings: number;
  /** Уникальных детей, записанных на пробные. */
  bookedChildren: number;
  /** Состоявшихся пробных занятий (занятия, не отменённые, уже прошедшие). */
  heldLessons: number;
  /** Посещённых пробных (записи со статусом «Посетил»). */
  attended: number;
  noShow: number;
  /** Первые платные продажи (FIRST_SALE) после посещённого пробного в окне атрибуции. */
  firstSales: number;
  /** firstSales / уникальные дети с посещённым пробным; null — знаменатель 0. */
  conversion: number | null;
}

export interface TrialAnalyticsRow extends TrialMetrics {
  key: string;
  label: string;
}

export interface TrialAnalyticsResponse {
  period: { from: string; to: string };
  totals: TrialMetrics;
  byBranch: TrialAnalyticsRow[];
  byCoach: TrialAnalyticsRow[];
  byGroup: TrialAnalyticsRow[];
  byDirection: TrialAnalyticsRow[];
  byResponsible: TrialAnalyticsRow[];
  byAge: TrialAnalyticsRow[];
  byWeekday: TrialAnalyticsRow[];
  byTime: TrialAnalyticsRow[];
  formula: {
    numerator: string;
    denominator: string;
    windowDays: number;
    windowAgreed: boolean;
    repeatTrials: string;
  };
  /** Разрезы ухода (причина, срок обучения) — модуль «Аналитика», пока не подключены. */
  notConnected: string[];
}
