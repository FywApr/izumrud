/**
 * Жизненный цикл ребёнка и причины ухода (ТЗ 2.4.1, 2.5.3; фаза B11).
 *
 * Лента собирается на сервере из существующих журналов; каждое событие ссылается на исходную запись
 * (`source`). События каждого типа видны только при праве своего модуля в области ребёнка; ИИН,
 * медицинские документы и медицинские отстранения в ленту не попадают.
 */
import type { ChildStatus, HistoryField } from './children.js';
import type { ContactType } from './documents.js';
import type { PageMeta } from './api.js';

export const LIFECYCLE_EVENT_TYPES = [
  'CHILD_CREATED',
  'STATUS_CHANGED',
  'RESPONSIBLE_ASSIGNED',
  'RESPONSIBLE_ENDED',
  'TRIAL_BOOKED',
  'TRIAL_RESULT',
  'TRIAL_FEEDBACK',
  'SERVICE_SOLD',
  'SERVICE_ENDED',
  'SERVICE_TRANSFER',
  'EXPULSION',
  'LEAVE_REASON',
  'PAYMENT',
  'DEBT_MONTH_END',
  'VACATION_RECALC',
  'ATTENDANCE_MONTH',
  'WORK_STATUS',
  'CONTACT',
  'RANK_ASSIGNED',
  'CRM_ACTION',
  'RECALCULATION',
  'CARD_CHANGED',
] as const;
export type LifecycleEventType = (typeof LIFECYCLE_EVENT_TYPES)[number];

export const LIFECYCLE_EVENT_LABELS: Record<LifecycleEventType, string> = {
  CHILD_CREATED: 'Карточка создана',
  STATUS_CHANGED: 'Смена статуса',
  RESPONSIBLE_ASSIGNED: 'Назначен ответственный администратор',
  RESPONSIBLE_ENDED: 'Ответственный администратор снят',
  TRIAL_BOOKED: 'Запись на пробное',
  TRIAL_RESULT: 'Итог пробного',
  TRIAL_FEEDBACK: 'Обратная связь тренера',
  SERVICE_SOLD: 'Оформлена услуга',
  SERVICE_ENDED: 'Услуга завершена',
  SERVICE_TRANSFER: 'Перевод',
  EXPULSION: 'Отчисление',
  LEAVE_REASON: 'Причина ухода',
  PAYMENT: 'Оплата',
  DEBT_MONTH_END: 'Задолженность на конец месяца',
  VACATION_RECALC: 'Перерасчёт за отпуск',
  ATTENDANCE_MONTH: 'Посещаемость за месяц',
  WORK_STATUS: 'Рабочий статус',
  CONTACT: 'Контакт с семьёй',
  RANK_ASSIGNED: 'Присвоен разряд',
  CRM_ACTION: 'Действие CRM',
  RECALCULATION: 'Перерасчёт',
  CARD_CHANGED: 'Изменена карточка',
};

export interface LifecyclePersonRef {
  id: string;
  fullName: string;
}

export interface LifecycleRef {
  id: string;
  name: string;
}

/** Ссылка на исходную запись журнала, из которой построено событие. */
export interface LifecycleSourceRef {
  table: string;
  id: string;
}

interface LifecycleEventBase<T extends LifecycleEventType, D> {
  /** Стабильный идентификатор события: `<type>:<source id>`. */
  id: string;
  type: T;
  /** Момент для сортировки (ISO 8601). Для событий «по дате» — полночь UTC этой даты. */
  at: string;
  /** Бизнес-дата YYYY-MM-DD, если событие относится к дате, а не к моменту. */
  date: string | null;
  actor: LifecyclePersonRef | null;
  branch: LifecycleRef | null;
  source: LifecycleSourceRef;
  data: D;
}

export type LifecycleEvent =
  | LifecycleEventBase<'CHILD_CREATED', { status: ChildStatus | null }>
  | LifecycleEventBase<
      'STATUS_CHANGED',
      { from: ChildStatus | null; to: ChildStatus; reason: string | null }
    >
  | LifecycleEventBase<'RESPONSIBLE_ASSIGNED', { admin: LifecyclePersonRef }>
  | LifecycleEventBase<'RESPONSIBLE_ENDED', { admin: LifecyclePersonRef }>
  | LifecycleEventBase<
      'TRIAL_BOOKED',
      { attempt: number; lessonAt: string; group: LifecycleRef | null; coach: LifecycleRef | null }
    >
  | LifecycleEventBase<
      'TRIAL_RESULT',
      { attempt: number; status: 'ATTENDED' | 'NO_SHOW' | 'CANCELLED' }
    >
  /** Текст обратной связи в ленту не копируется — открывается в карточке пробного (trials.read). */
  | LifecycleEventBase<'TRIAL_FEEDBACK', { attempt: number; version: number }>
  | LifecycleEventBase<
      'SERVICE_SOLD',
      {
        serviceId: string;
        /** FIRST_SALE / RENEWAL / RETURNING_CLIENT (ТЗ 2.1.10); null — услуга до учёта продаж. */
        saleType: 'FIRST_SALE' | 'RENEWAL' | 'RETURNING_CLIENT' | null;
        /** Читаемое название типа продажи. */
        saleTypeLabel?: string | null;
        /** Тариф на момент оформления (снимок версии условий v1), не текущий. */
        tariff: LifecycleRef;
        category: string;
        /** Группа на момент оформления (версия условий v1): после перевода не меняется. */
        group: LifecycleRef | null;
        /** Тренер на момент оформления. */
        coach?: LifecycleRef | null;
        startDate: string;
        /** Только при праве finance.read; иначе null. Цена продажи на момент оформления. */
        finalPrice: string | null;
      }
    >
  | LifecycleEventBase<
      'SERVICE_ENDED',
      { serviceId: string; tariff: LifecycleRef; endReason: 'COMPLETED' | 'EXPELLED' | null }
    >
  | LifecycleEventBase<
      'SERVICE_TRANSFER',
      {
        serviceId: string;
        fromBranch: LifecycleRef | null;
        toBranch: LifecycleRef | null;
        fromGroup: LifecycleRef | null;
        toGroup: LifecycleRef | null;
        /** Тариф и тренер до/после перевода (снимки версий условий). */
        fromTariff?: LifecycleRef | null;
        toTariff?: LifecycleRef | null;
        fromCoach?: LifecycleRef | null;
        toCoach?: LifecycleRef | null;
        /** Период прежних условий (даты включительно): validTo = день перед переводом. */
        fromPeriod?: { from: string; to: string | null } | null;
        /** Цена условий до/после; только при праве finance.read, иначе null. */
        fromPrice?: string | null;
        toPrice?: string | null;
        reason: string;
      }
    >
  | LifecycleEventBase<'EXPULSION', { expulsionId: string; reason: string }>
  | LifecycleEventBase<
      'LEAVE_REASON',
      {
        expulsionId: string;
        source: LeaveReasonSource;
        channel: LeaveReasonChannel;
        reason: LifecycleRef | null;
        /** Заменена более новой версией. */
        superseded: boolean;
      }
    >
  | LifecycleEventBase<
      'PAYMENT',
      { number: string; /** Только при праве finance.read; иначе null. */ amount: string | null }
    >
  | LifecycleEventBase<
      'DEBT_MONTH_END',
      { month: string; /** Только при праве finance.read; иначе null. */ amount: string | null }
    >
  | LifecycleEventBase<'VACATION_RECALC', { periodFrom: string; periodTo: string; status: string }>
  | LifecycleEventBase<
      'ATTENDANCE_MONTH',
      {
        month: string;
        present: number;
        /** «Не пришёл» (ABSENT) — пропуск по правилу зоны риска. */
        missed: number;
        vacation: number;
        /** Болезнь и «не допущен» без разбивки (медицинские сведения в ленту не попадают). */
        otherAbsences: number;
        /** Самая длинная серия пропусков подряд, начавшаяся в этом месяце. */
        longestMissedStreak: number;
      }
    >
  | LifecycleEventBase<'WORK_STATUS', { status: LifecycleRef; color: string }>
  | LifecycleEventBase<'CONTACT', { type: ContactType; result: string }>
  | LifecycleEventBase<'RANK_ASSIGNED', { rank: string }>
  /** Только вид и статус события CRM; payload и ошибки не раскрываются. */
  | LifecycleEventBase<'CRM_ACTION', { kind: string; status: string }>
  /** Перерасчёт (индивидуальный, по переводу). По болезни не показывается; сумма — при finance.read. */
  | LifecycleEventBase<
      'RECALCULATION',
      {
        kind: string;
        kindLabel: string;
        periodFrom: string;
        periodTo: string;
        status: string;
        statusLabel: string;
        amount: string | null;
      }
    >
  /** Изменение карточки из журнала аудита (children.history.read); значения читаемы, ИИН — «изменён». */
  | LifecycleEventBase<'CARD_CHANGED', { action: string; title: string; fields: HistoryField[] }>;

export interface ChildLifecycleSummary {
  status: ChildStatus;
  firstTrialAt: string | null;
  /** Первая оформленная услуга (дата начала). */
  firstServiceOn: string | null;
  /** Последнее отчисление, если ребёнок сейчас отчислен или был отчислен. */
  lastExpelledOn: string | null;
  returnsCount: number;
  /** Текущая задолженность — только при праве finance.read; иначе null. */
  currentDebt: string | null;
}

export interface ChildLifecycleView {
  child: { id: string; code: string; fullName: string; status: ChildStatus };
  summary: ChildLifecycleSummary;
  items: LifecycleEvent[];
  meta: PageMeta;
  /** Типы событий, скрытые из-за отсутствия прав (для подсказки в UI). */
  hiddenTypes: LifecycleEventType[];
}

// ---------------------------------------------------------------------------
// Причины ухода
// ---------------------------------------------------------------------------

export const LEAVE_REASON_SOURCES = ['ADMIN', 'PARENT'] as const;
export type LeaveReasonSource = (typeof LEAVE_REASON_SOURCES)[number];
export const LEAVE_REASON_SOURCE_LABELS: Record<LeaveReasonSource, string> = {
  ADMIN: 'По мнению ответственного администратора',
  PARENT: 'Со слов родителя',
};

export const LEAVE_REASON_CHANNELS = ['STAFF', 'CRM'] as const;
export type LeaveReasonChannel = (typeof LEAVE_REASON_CHANNELS)[number];

export interface LeaveReasonView {
  id: string;
  organizationId: string;
  name: string;
  active: boolean;
  sortOrder: number;
}

export interface ChildLeaveReasonRecordView {
  id: string;
  expulsionId: string;
  source: LeaveReasonSource;
  channel: LeaveReasonChannel;
  reason: LifecycleRef | null;
  comment: string | null;
  contactId: string | null;
  recordedBy: LifecyclePersonRef | null;
  recordedAt: string;
  supersededAt: string | null;
  supersededBy: LifecyclePersonRef | null;
  previousId: string | null;
}

/**
 * Сравнение причин (ТЗ 2.4.1): true — обе указаны по справочнику и различаются; false — совпадают;
 * null — сравнить нельзя (одной нет или причина родителя записана только текстом).
 */
export type LeaveReasonMismatch = boolean | null;

export interface ExpulsionLeaveReasonsView {
  expulsion: { id: string; expelledOn: string; branch: LifecycleRef; reason: string };
  admin: ChildLeaveReasonRecordView | null;
  parent: ChildLeaveReasonRecordView | null;
  mismatch: LeaveReasonMismatch;
  /** Все версии обеих причин, новые сверху. */
  history: ChildLeaveReasonRecordView[];
}

export interface LeaveReportRow {
  expulsionId: string;
  child: { id: string; code: string; fullName: string };
  branch: LifecycleRef;
  expelledOn: string;
  /** Ответственный администратор ребёнка в филиале на момент отчисления. */
  responsibleAdmin: LifecyclePersonRef | null;
  admin: { reason: LifecycleRef | null; comment: string | null; recordedAt: string } | null;
  parent: {
    reason: LifecycleRef | null;
    comment: string | null;
    channel: LeaveReasonChannel;
    recordedAt: string;
  } | null;
  mismatch: LeaveReasonMismatch;
}

export interface LeaveReportReasonCount {
  /** null — «Не указана». */
  reason: LifecycleRef | null;
  admin: number;
  parent: number;
}

export interface LeaveReport {
  items: LeaveReportRow[];
  meta: PageMeta;
  summary: {
    departures: number;
    withAdminReason: number;
    withParentReason: number;
    withBoth: number;
    mismatches: number;
    byReason: LeaveReportReasonCount[];
  };
}
