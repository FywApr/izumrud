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
  'RANK_APPLICATION',
  'RANK_PETITION',
  'PAYSLIP',
] as const;
/**
 * Служебный тип сетевого шаблона акта передачи по пакету франшизы (ТЗ 2.5.17). Не входит в
 * DOCUMENT_TEMPLATE_TYPES: общий справочник шаблонов его не создаёт и не показывает; редактируется через
 * `/franchise/fulfillment/act-template`.
 */
export const FRANCHISE_TRANSFER_ACT_TEMPLATE_TYPE = 'FRANCHISE_TRANSFER_ACT' as const;
export type DocumentTemplateType =
  (typeof DOCUMENT_TEMPLATE_TYPES)[number] | typeof FRANCHISE_TRANSFER_ACT_TEMPLATE_TYPE;
export const DOCUMENT_TEMPLATE_TYPE_LABELS: Record<DocumentTemplateType, string> = {
  APPLICATION: 'Заявление',
  EXPULSION_ORDER: 'Приказ на отчисление',
  DETACHMENT_SHEET: 'Открепительный лист',
  MEMO: 'Докладная',
  RANK_APPLICATION: 'Заявление на разряд',
  RANK_PETITION: 'Ходатайство (Қолдау хат) на разряд',
  PAYSLIP: 'Расчётный лист',
  FRANCHISE_TRANSFER_ACT: 'Акт передачи по пакету франшизы',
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
  // Заявки на разряды (ТЗ 2.3.7)
  'rank.competition': 'Соревнование',
  'rank.competitionDate': 'Дата соревнования',
  'rank.result': 'Результат',
  'rank.requested': 'Запрашиваемый разряд',
  'rank.notes': 'Дополнительные подтверждения и примечания (необязательно)',
  'rank.addressee': 'Адресат (председатель комиссии)',
  'school.name': 'Школа (организация)',
  'school.address': 'Адрес школы',
  'school.directorName': 'Руководитель школы',
  // Расчётный лист (ТЗ 2.3.17)
  'payslip.period': 'Расчётный период (месяц)',
  'payslip.employee': 'Сотрудник',
  'payslip.personnelNumber': 'Табельный номер',
  'payslip.position': 'Должность',
  'payslip.payType': 'Тип оплаты',
  'payslip.accrued': 'Итого начислено',
  'payslip.bonuses': 'Бонусы и доплаты',
  'payslip.deductions': 'Удержания',
  'payslip.taxes': 'Налоги',
  'payslip.net': 'К выплате',
  'payslip.paid': 'Фактически выплачено',
  'payslip.remaining': 'Остаток к выплате',
  'payslip.payoutStatus': 'Статус выплаты',
  'payslip.lines': 'Строки расчёта (список)',
  'payslip.comment': 'Комментарий руководителя',
  'payslip.coach': 'Тренер: занятия, замены, недополученное по долгам (список)',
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

/**
 * Причины риска (ТЗ 2.4.2; Замечания 30.11, 1.7). `NO_MEDICAL_CLEARANCE` и `LOW_ATTENDANCE` оставлены
 * в перечне для совместимости, но сервер их больше не формирует: допуск — отдельное предупреждение,
 * а посещаемость оценивается по `CONSECUTIVE_ABSENCES` и `NO_ATTENDANCE_DAYS`.
 */
export const RISK_REASONS = [
  'UNPAID_CHARGES',
  'LOW_ATTENDANCE',
  'NO_MEDICAL_CLEARANCE',
  'OVERDUE_TASK',
  'OVERDUE_PROMISED_PAYMENT',
  'CONSECUTIVE_ABSENCES',
  'NO_ATTENDANCE_DAYS',
  'WORK_STATUS_RISK',
] as const;
export type RiskReason = (typeof RISK_REASONS)[number];
export const RISK_REASON_LABELS: Record<RiskReason, string> = {
  UNPAID_CHARGES: 'Неоплаченные начисления',
  LOW_ATTENDANCE: 'Низкая посещаемость',
  NO_MEDICAL_CLEARANCE: 'Нет действующего медицинского допуска',
  OVERDUE_TASK: 'Просроченная задача',
  OVERDUE_PROMISED_PAYMENT: 'Просрочена обещанная дата оплаты',
  CONSECUTIVE_ABSENCES: 'Пропуски занятий подряд',
  NO_ATTENDANCE_DAYS: 'Нет посещений за период',
  WORK_STATUS_RISK: 'Рабочий статус с признаком риска',
};

/** Настройки порогов риска. NULL у порога посещаемости — правило выключено (не «нет риска»). */
export interface RiskSettingsView {
  attendanceThresholdPercent: number;
  attendanceWindowDays: number;
  unpaidCheckDayOfMonth: number;
  clearanceExpiringDays: number;
  /** N пропусков подряд (1–50); null — правило выключено. */
  consecutiveAbsences: number | null;
  /** Нет посещений N дней (1–365); null — правило выключено. */
  noAttendanceDays: number | null;
  /** Хранятся, но не применяются до согласования Q-CF-10 (даты долга). */
  paymentDueDay: number | null;
  debtOverdueDay: number | null;
  criticalDebtDay: number | null;
  /** Поля настроек, не влияющие на поведение до согласования. */
  notApplied: ('paymentDueDay' | 'debtOverdueDay' | 'criticalDebtDay')[];
  notAppliedMessage: string;
}

export const RISK_SETTINGS_NOT_APPLIED_MESSAGE =
  'Не применяются до согласования дат задолженности (Q-CF-10); действует прежнее правило — неоплачено на день проверки';

export interface RiskReasonView {
  reason: RiskReason;
  detail: string | null;
}

export interface ChildRiskView {
  reasons: RiskReasonView[];
  /** Источники, модули которых ещё не подключены (риск не рассчитывается, а не равен нулю). */
  notConnected: { reason: RiskReason; module: 'finance' | 'attendance' }[];
  /** Источники, выключенные настройкой (порог не задан): риск по ним не рассчитывается. */
  disabled: { reason: RiskReason; why: 'THRESHOLD_NOT_SET'; message: string }[];
  settings: RiskSettingsView;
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

/** Рабочий статус в справочнике (Замечания 30.11, 1.8). */
export interface WorkStatusDefinitionView {
  id: string;
  name: string;
  /** #RRGGBB */
  color: string;
  reasonRequired: boolean;
  commentRequired: boolean;
  countsAsRisk: boolean;
  active: boolean;
  sortOrder: number;
  /** Прежнее значение перечня (статусы до справочника) — только история. */
  legacyCode: WorkStatus | null;
}

export interface WorkStatusRef {
  id: string;
  name: string;
  color: string;
}

export interface WorkStatusView {
  id: string;
  /** Определение из справочника (для прежних записей — сопоставленное неактивное). */
  definition: WorkStatusRef;
  /** Прежнее значение перечня; у новых записей — null. */
  status: WorkStatus | null;
  reason: string | null;
  branchId: string | null;
  task: { id: string; number: string; status: string } | null;
  comment: string | null;
  setBy: { id: string; fullName: string } | null;
  createdAt: string;
}

/** Аналитика рабочих статусов (Замечания 30.11, 1.8). */
export interface WorkStatusAnalytics {
  generatedAt: string;
  /** Текущее число детей по статусам. */
  byStatus: (WorkStatusRef & { count: number })[];
  byBranch: {
    branchId: string;
    branchName: string;
    statuses: { statusId: string; count: number }[];
  }[];
  /** `administrator: null` — ребёнок без ответственного администратора. */
  byAdministrator: {
    administrator: { id: string; fullName: string } | null;
    statuses: { statusId: string; count: number }[];
  }[];
  /** Динамика: на конец месяца (Asia/Almaty), последние 12 месяцев, по последнему статусу ребёнка. */
  monthly: { month: string; statuses: { statusId: string; count: number }[] }[];
  /** Дней в статусе «Не ходит» до следующего изменения статуса. */
  notAttending: {
    statusId: string | null;
    closedCases: number;
    avgDays: number | null;
    maxDays: number | null;
    openCases: number;
    openAvgDays: number | null;
    openMaxDays: number | null;
  };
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
