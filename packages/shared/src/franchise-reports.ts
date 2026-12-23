/** Контракты отчётности франчайзи и ограниченного режима (ТЗ 2.5.12, 2.5.18; этап 7, пакет H; ADR-066, ADR-068). */

export const FRANCHISE_REPORT_PERIODICITIES = ['MONTHLY', 'QUARTERLY', 'ONE_TIME'] as const;
export type FranchiseReportPeriodicity = (typeof FRANCHISE_REPORT_PERIODICITIES)[number];
export const FRANCHISE_REPORT_PERIODICITY_LABELS: Record<FranchiseReportPeriodicity, string> = {
  MONTHLY: 'Ежемесячно',
  QUARTERLY: 'Ежеквартально',
  ONE_TIME: 'Разовый',
};

/** Статусы по ТЗ 2.5.12. «Просрочен» — отдельный вычисляемый признак, не статус. */
export const FRANCHISE_REPORT_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'NEEDS_REVISION',
  'ACCEPTED',
] as const;
export type FranchiseReportStatus = (typeof FRANCHISE_REPORT_STATUSES)[number];
export const FRANCHISE_REPORT_STATUS_LABELS: Record<FranchiseReportStatus, string> = {
  DRAFT: 'Черновик',
  SUBMITTED: 'Отправлен',
  IN_REVIEW: 'На проверке',
  NEEDS_REVISION: 'На доработке',
  ACCEPTED: 'Принят',
};

export const FRANCHISE_REPORT_EVENT_KINDS = [
  'CREATED',
  'FILE_ADDED',
  'FILE_REMOVED',
  'SUBMITTED',
  'RESUBMITTED',
  'REVIEW_STARTED',
  'RETURNED',
  'ACCEPTED',
  'COMMENT',
  'RESPONSIBLE_CHANGED',
  'REMINDER',
  'HQ_SLA_OVERDUE',
  'HQ_ESCALATED',
  'HQ_ESCALATION_NO_TARGET',
] as const;
export type FranchiseReportEventKind = (typeof FRANCHISE_REPORT_EVENT_KINDS)[number];

export interface FranchiseReportTypeView {
  id: string;
  name: string;
  description: string | null;
  periodicity: FranchiseReportPeriodicity;
  /** День месяца, следующего за периодом (1–28); для разового — null. */
  dueDay: number | null;
  mandatory: boolean;
  /** Комплектность (Q-FR-12): минимум вложений для отправки. */
  minFiles: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FranchiseReportFileView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface FranchiseReportEventView {
  id: string;
  kind: FranchiseReportEventKind;
  fromStatus: FranchiseReportStatus | null;
  toStatus: FranchiseReportStatus | null;
  comment: string | null;
  dueAt: string | null;
  actorUserId: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface FranchiseReportView {
  id: string;
  organizationId: string;
  organizationName: string;
  typeId: string;
  typeName: string;
  periodicity: FranchiseReportPeriodicity;
  mandatory: boolean;
  minFiles: number;
  /** Первый день периода (`YYYY-MM-DD`). */
  periodStart: string;
  periodEnd: string;
  status: FranchiseReportStatus;
  responsibleUserId: string | null;
  responsibleName: string | null;
  /** Срок сдачи (момент, не включительно). */
  dueAt: string;
  /** Просрочен: DRAFT/NEEDS_REVISION и срок истёк. Не статус и не подменяет его. */
  overdue: boolean;
  submittedAt: string | null;
  /** Срок ответа головного офиса и признак его нарушения — не ограничивает франчайзи. */
  reviewDueAt: string | null;
  hqOverdue: boolean;
  returnedAt: string | null;
  acceptedAt: string | null;
  filesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FranchiseReportDetailView extends FranchiseReportView {
  files: FranchiseReportFileView[];
  history: FranchiseReportEventView[];
  /** Какие действия доступны текущему пользователю (подсказка UI; сервер проверяет всё сам). */
  actions: FranchiseReportAction[];
}

export const FRANCHISE_REPORT_ACTIONS = [
  'edit',
  'submit',
  'start_review',
  'return',
  'accept',
  'comment',
] as const;
export type FranchiseReportAction = (typeof FRANCHISE_REPORT_ACTIONS)[number];

export interface FranchiseReportSettingsView {
  defaultMonthlyDueDay: number;
  revisionWorkingDays: number;
  hqAnswerWorkingDays: number;
  hqEscalationWorkingDays: number;
  reminderDaysBefore: number[];
  hqDefaultResponsibleUserId: string | null;
  hqEscalationUserId: string | null;
  updatedAt: string;
}

export interface FranchiseRestrictionOverrideView {
  id: string;
  reason: string;
  validUntil: string;
  active: boolean;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface FranchiseRestrictionEventView {
  id: string;
  kind: 'ENABLED' | 'DISABLED' | 'OVERRIDE_GRANTED' | 'OVERRIDE_REVOKED';
  reportId: string | null;
  reason: string | null;
  actorName: string | null;
  createdAt: string;
}

/** Состояние ограниченного режима организации (вычисляется из просроченных обязательных отчётов и ручных снятий). */
export interface FranchiseRestrictionView {
  organizationId: string;
  restricted: boolean;
  /** Просроченные обязательные отчёты, из-за которых режим включён (без учёта ручного снятия). */
  overdueReports: Array<{ id: string; typeName: string; periodStart: string; dueAt: string }>;
  /** Действующее ручное снятие, если есть. */
  activeOverride: FranchiseRestrictionOverrideView | null;
  /** Что заблокировано (ТЗ 2.5.18); остальное доступно. */
  blocked: Array<'BRANCH_CREATE' | 'PACKAGE_PROCESS_START'>;
  events: FranchiseRestrictionEventView[];
}

/** Ответ 409 `FRANCHISE_RESTRICTED` и действия под защитой режима. */
export type RestrictedAction = 'BRANCH_CREATE' | 'PACKAGE_PROCESS_START';

export interface FranchiseReportsSummaryView {
  organizationId: string;
  /** Ближайшие сроки и последние отчёты для блока «Отчётность в ГО» (ТЗ 2.5.12). */
  upcoming: FranchiseReportView[];
  recent: FranchiseReportView[];
  restricted: boolean;
}
