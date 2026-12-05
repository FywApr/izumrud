/**
 * Документы по шаблонам и докладные (ТЗ 2.1.30), уведомления, подготовка «Моей базы» (ТЗ 2.4.2)
 * и заявки родителя на мероприятия (ТЗ 2.1.6).
 */

// ---------------------------------------------------------------------------
// Шаблоны документов (ТЗ 2.1.30)
// ---------------------------------------------------------------------------
export const DOCUMENT_TEMPLATE_TYPES = [
  'APPLICATION',
  'EXPULSION_ORDER',
  'DETACHMENT_SHEET',
  'MEMO',
] as const;
export type DocumentTemplateType = (typeof DOCUMENT_TEMPLATE_TYPES)[number];
export const DOCUMENT_TEMPLATE_TYPE_LABELS: Record<DocumentTemplateType, string> = {
  APPLICATION: 'Заявление',
  EXPULSION_ORDER: 'Приказ на отчисление',
  DETACHMENT_SHEET: 'Открепительный лист',
  MEMO: 'Докладная',
};

/**
 * Плейсхолдеры подставляет сервер; в шаблоне нет кода — только `{{ключ}}` из этого списка
 * и служебные строки `[[подпись]]`, `[[печать]]`.
 */
export const TEMPLATE_PLACEHOLDERS = {
  'child.fullName': 'ФИО ребёнка',
  'child.birthDate': 'Дата рождения ребёнка',
  'child.code': 'Код ребёнка',
  'branch.name': 'Филиал',
  'branch.address': 'Адрес филиала',
  'employee.fullName': 'Ответственный сотрудник',
  'author.fullName': 'Автор документа',
  'document.date': 'Дата документа',
  basis: 'Основание',
  operation: 'Связанная операция',
  'memo.addressee': 'Адресат докладной',
  'memo.event': 'Описание события',
  'memo.proposals': 'Предложения автора',
} as const;
export type TemplatePlaceholder = keyof typeof TEMPLATE_PLACEHOLDERS;
export const TEMPLATE_SIGNATURE_MARKER = '[[подпись]]';
export const TEMPLATE_STAMP_MARKER = '[[печать]]';

export interface DocumentTemplateVersionView {
  id: string;
  version: number;
  content: string;
  signatureLabel: string | null;
  hasStamp: boolean;
  comment: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface DocumentTemplateView {
  id: string;
  type: DocumentTemplateType;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  isOfficial: boolean;
  currentVersion: number;
  current: DocumentTemplateVersionView;
  updatedAt: string;
}

export interface DocumentTemplateDetail extends DocumentTemplateView {
  versions: DocumentTemplateVersionView[];
}

export interface GeneratedDocumentView {
  id: string;
  type: DocumentTemplateType;
  templateName: string;
  templateVersion: number;
  isOfficialTemplate: boolean;
  childId: string;
  relatedTaskId: string | null;
  relatedServiceId: string | null;
  basis: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  generatedBy: { id: string; fullName: string } | null;
  generatedAt: string;
  /** Отчисление, по которому документ сформирован автоматически (ТЗ 2.1.8). */
  expulsionId: string | null;
  /** «Сформирован» → «Готов к печати» → «Подписан» (отметка сотрудника, не ЭЦП — Q-D2). */
  stage: GeneratedDocumentStage;
  readyAt: string | null;
  readyBy: { id: string; fullName: string } | null;
  signedAt: string | null;
  signedBy: { id: string; fullName: string } | null;
  signatureNote: string | null;
}

export const GENERATED_DOCUMENT_STAGES = ['GENERATED', 'READY_TO_PRINT', 'SIGNED'] as const;
export type GeneratedDocumentStage = (typeof GENERATED_DOCUMENT_STAGES)[number];
export const GENERATED_DOCUMENT_STAGE_LABELS: Record<GeneratedDocumentStage, string> = {
  GENERATED: 'Сформирован',
  READY_TO_PRINT: 'Готов к печати',
  SIGNED: 'Подписан',
};

/**
 * Отметка этапа документа. «Подписан» — подтверждение сотрудником факта подписи на бумаге
 * (комментарий обязателен), а не электронная подпись. «Готов к печати» — только для формы,
 * утверждённой заказчиком.
 */
export interface DocumentStageInput {
  stage: Exclude<GeneratedDocumentStage, 'GENERATED'>;
  note?: string;
}

export interface GenerateDocumentInput {
  templateId: string;
  childId: string;
  branchId?: string;
  basis?: string;
  relatedTaskId?: string;
  relatedServiceId?: string;
  relatedOperationRef?: string;
  memo?: { addresseeId: string; event: string; proposals?: string };
}

export interface DocumentPreview {
  content: string;
  missing: string[];
}

// ---------------------------------------------------------------------------
// Уведомления
// ---------------------------------------------------------------------------
export interface NotificationView {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  childId: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Событие уведомления родителя: канала нет — отправка не имитируется (ТЗ 2.1.28). */
export interface ParentNotificationEventView {
  id: string;
  kind: string;
  title: string;
  parent: { id: string; fullName: string } | null;
  delivery: 'PENDING_CHANNEL' | 'SENT' | 'FAILED' | 'DELIVERED';
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Подготовка «Моей базы» (ТЗ 2.4.2)
// ---------------------------------------------------------------------------
export const WORK_STATUSES = [
  'NEED_CONTACT',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'ACCOUNTING_REQUEST',
  'RESOLVED',
] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
/** Рабочие статусы отражают обработку, не образуют воронку и не меняют статус ребёнка. */
export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  NEED_CONTACT: 'Нужно связаться',
  IN_PROGRESS: 'В работе',
  WAITING_CLIENT: 'Ожидаем клиента',
  ACCOUNTING_REQUEST: 'Запрос в отдел учёта',
  RESOLVED: 'Вопрос решён',
};

export const CONTACT_TYPES = ['CALL', 'MESSAGE', 'MEETING', 'OTHER'] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];
export const CONTACT_TYPE_LABELS: Record<ContactType, string> = {
  CALL: 'Звонок',
  MESSAGE: 'Сообщение',
  MEETING: 'Встреча',
  OTHER: 'Другое',
};

export const RISK_REASONS = [
  'UNPAID_CHARGES',
  'LOW_ATTENDANCE',
  'NO_MEDICAL_CLEARANCE',
  'OVERDUE_TASK',
  'OVERDUE_PROMISED_PAYMENT',
] as const;
export type RiskReason = (typeof RISK_REASONS)[number];
export const RISK_REASON_LABELS: Record<RiskReason, string> = {
  UNPAID_CHARGES: 'Неоплаченные начисления',
  LOW_ATTENDANCE: 'Низкая посещаемость',
  NO_MEDICAL_CLEARANCE: 'Нет действующего медицинского допуска',
  OVERDUE_TASK: 'Просроченная задача',
  OVERDUE_PROMISED_PAYMENT: 'Просрочена обещанная дата оплаты',
};

export interface RiskReasonView {
  reason: RiskReason;
  detail: string | null;
}

export interface ChildRiskView {
  reasons: RiskReasonView[];
  /** Источники, модули которых ещё не подключены (риск не рассчитывается, а не равен нулю). */
  notConnected: { reason: RiskReason; module: 'finance' | 'attendance' }[];
  settings: {
    attendanceThresholdPercent: number;
    attendanceWindowDays: number;
    unpaidCheckDayOfMonth: number;
    clearanceExpiringDays: number;
  };
}

export interface ResponsibleAdminView {
  id: string;
  branch: { id: string; name: string };
  user: { id: string; fullName: string };
  validFrom: string;
  validTo: string | null;
  reason: string | null;
  assignedBy: { id: string; fullName: string } | null;
}

export interface WorkStatusView {
  id: string;
  status: WorkStatus;
  branchId: string | null;
  task: { id: string; number: string; status: string } | null;
  comment: string | null;
  setBy: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ContactView {
  id: string;
  type: ContactType;
  contactedAt: string;
  result: string;
  comment: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  /** Обещанная дата оплаты (ТЗ 2.2.13). */
  promisedPaymentOn: string | null;
  admin: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface ChildClientWorkView {
  responsible: ResponsibleAdminView[];
  responsibleHistory: ResponsibleAdminView[];
  workStatus: WorkStatusView | null;
  workStatusHistory: WorkStatusView[];
  contacts: ContactView[];
  risk: ChildRiskView;
  abilities: { assignResponsible: boolean; manage: boolean };
}

// ---------------------------------------------------------------------------
// Заявки родителя на мероприятия (ТЗ 2.1.6) — контракт будущего портала
// ---------------------------------------------------------------------------
export const PARENT_APPLICATION_STATUSES = [
  'DRAFT',
  'PENDING_CONFIRMATION',
  'WAITLISTED',
  'CONFIRMED',
  'CANCELLATION_REQUESTED',
  'CANCELLED',
] as const;
export type ParentApplicationStatus = (typeof PARENT_APPLICATION_STATUSES)[number];
/** Статусы раздела «Мои заявки» (ТЗ 2.1.6) — не смешиваются со статусами детей, услуг и задач. */
export const PARENT_APPLICATION_STATUS_LABELS: Record<ParentApplicationStatus, string> = {
  DRAFT: 'Черновик',
  PENDING_CONFIRMATION: 'Ожидает подтверждения',
  WAITLISTED: 'В листе ожидания',
  CONFIRMED: 'Подтверждена',
  CANCELLATION_REQUESTED: 'Запрошена отмена',
  CANCELLED: 'Отменена',
};

export interface ParentEventApplication {
  id: string;
  parentId: string;
  /** Один или несколько детей родителя в одной заявке (ТЗ 2.1.6). */
  childIds: string[];
  eventId: string;
  status: ParentApplicationStatus;
  createdAt: string;
  updatedAt: string;
  history: { status: ParentApplicationStatus; at: string; actor: 'PARENT' | 'STAFF' | 'SYSTEM' }[];
}
