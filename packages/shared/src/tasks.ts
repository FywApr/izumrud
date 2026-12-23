/**
 * Задачи и запросы в отдел учёта (ТЗ 2.1.29). Запрос — задача общего механизма «Задачи»
 * с фиксированным типом; произвольный конструктор форм и новые типы не предусмотрены.
 */

export const TASK_KINDS = [
  'GENERAL',
  'ACCOUNTING_REQUEST',
  'MEMO',
  'ATTENDANCE_MISSING',
  'TRIAL_FEEDBACK',
  'PAYMENT_PROMISE',
  'CLIENT_CARE',
  'FRANCHISE',
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
/** Виды, которые сотрудник создаёт вручную; остальные — системные (ТЗ 2.1.21, 2.1.26). */
export const MANUAL_TASK_KINDS = ['GENERAL', 'ACCOUNTING_REQUEST', 'MEMO'] as const;
export type ManualTaskKind = (typeof MANUAL_TASK_KINDS)[number];
export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  GENERAL: 'Задача',
  ACCOUNTING_REQUEST: 'Запрос в отдел учёта',
  MEMO: 'Докладная',
  ATTENDANCE_MISSING: 'Посещаемость не отмечена',
  TRIAL_FEEDBACK: 'Обратная связь после пробного',
  PAYMENT_PROMISE: 'Обещанная дата оплаты',
  CLIENT_CARE: 'Клиентская работа',
  FRANCHISE: 'Задача этапа запуска франчайзи',
};

export const ACCOUNTING_REQUEST_TYPES = [
  'SICK_RECALC',
  'VACATION_RECALC',
  'INDIVIDUAL_RECALC',
  'PAYMENT_CHECK',
  'REFUND',
  'DEBT_WRITE_OFF',
  'CHARGE_CORRECTION',
] as const;
export type AccountingRequestType = (typeof ACCOUNTING_REQUEST_TYPES)[number];
export const ACCOUNTING_REQUEST_TYPE_LABELS: Record<AccountingRequestType, string> = {
  SICK_RECALC: 'Перерасчёт по болезни',
  VACATION_RECALC: 'Перерасчёт по отпуску',
  INDIVIDUAL_RECALC: 'Индивидуальный перерасчёт',
  PAYMENT_CHECK: 'Проверка или распределение оплаты',
  REFUND: 'Возврат',
  DEBT_WRITE_OFF: 'Списание долга',
  CHARGE_CORRECTION: 'Исправление начисления',
};

/** Дополнительные поля запроса (типизированные, не JSON-конструктор). */
export const REQUEST_FIELDS = [
  'service',
  'period',
  'supportingDocument',
  'paymentRef',
  'amount',
  'receipt',
  'application',
  'debtRef',
  'decision',
] as const;
export type RequestField = (typeof REQUEST_FIELDS)[number];
export const REQUEST_FIELD_LABELS: Record<RequestField, string> = {
  service: 'Услуга',
  period: 'Период',
  supportingDocument: 'Подтверждающий документ',
  paymentRef: 'Финансовая операция / исходная оплата',
  amount: 'Сумма',
  receipt: 'Чек (ручной платёж другим способом)',
  application: 'Заявление',
  debtRef: 'Задолженность',
  decision: 'Решение руководителя',
};

/** Какие доп. поля предусмотрены для типа (ТЗ 2.1.29). Обязательность настраивается. */
export const REQUEST_TYPE_FIELDS: Record<AccountingRequestType, readonly RequestField[]> = {
  SICK_RECALC: ['service', 'period', 'supportingDocument'],
  VACATION_RECALC: ['service', 'period', 'supportingDocument'],
  INDIVIDUAL_RECALC: ['service', 'period', 'supportingDocument'],
  PAYMENT_CHECK: ['paymentRef', 'amount', 'receipt'],
  REFUND: ['paymentRef', 'amount', 'application'],
  DEBT_WRITE_OFF: ['debtRef', 'amount', 'decision'],
  CHARGE_CORRECTION: ['service', 'period'],
};

/** Поля-вложения: выполняются вложением соответствующего вида. */
export const REQUEST_FIELD_ATTACHMENT: Partial<Record<RequestField, TaskAttachmentKind>> = {
  supportingDocument: 'SUPPORTING_DOCUMENT',
  receipt: 'RECEIPT',
  application: 'APPLICATION',
  decision: 'DECISION',
};

export const TASK_ATTACHMENT_KINDS = [
  'SUPPORTING_DOCUMENT',
  'RECEIPT',
  'APPLICATION',
  'DECISION',
  'OTHER',
] as const;
export type TaskAttachmentKind = (typeof TASK_ATTACHMENT_KINDS)[number];
export const TASK_ATTACHMENT_KIND_LABELS: Record<TaskAttachmentKind, string> = {
  SUPPORTING_DOCUMENT: 'Подтверждающий документ',
  RECEIPT: 'Чек',
  APPLICATION: 'Заявление',
  DECISION: 'Решение руководителя',
  OTHER: 'Другое',
};

export const TASK_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_PROGRESS',
  'NEEDS_INFO',
  'ON_APPROVAL',
  'DONE',
  'REJECTED',
  'CANCELLED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  DRAFT: 'Черновик',
  SUBMITTED: 'Отправлен',
  IN_PROGRESS: 'В работе',
  NEEDS_INFO: 'Нужны данные',
  ON_APPROVAL: 'На согласовании',
  DONE: 'Выполнен',
  REJECTED: 'Отклонён',
  CANCELLED: 'Отменён',
};
export const OPEN_TASK_STATUSES: readonly TaskStatus[] = [
  'SUBMITTED',
  'IN_PROGRESS',
  'NEEDS_INFO',
  'ON_APPROVAL',
];
/** Статусы, в которых срок идёт (в «Нужны данные» срок приостановлен). */
export const SLA_RUNNING_STATUSES: readonly TaskStatus[] = [
  'SUBMITTED',
  'IN_PROGRESS',
  'ON_APPROVAL',
];

/** Действия над задачей. Кто может выполнить — проверяет сервер. */
export const TASK_ACTIONS = [
  'submit',
  'take',
  'request_info',
  'answer',
  'send_to_approval',
  'approve',
  'return',
  'complete',
  'reject',
  'cancel',
] as const;
export type TaskAction = (typeof TASK_ACTIONS)[number];
export const TASK_ACTION_LABELS: Record<TaskAction, string> = {
  submit: 'Отправить',
  take: 'Взять в работу',
  request_info: 'Запросить данные',
  answer: 'Ответить',
  send_to_approval: 'Передать на согласование',
  approve: 'Согласовать и выполнить',
  return: 'Вернуть в работу',
  complete: 'Выполнено',
  reject: 'Отклонить',
  cancel: 'Отменить',
};

export interface TaskTransitionRule {
  from: readonly TaskStatus[];
  to: TaskStatus;
  /** Кто выполняет: автор, обработчик (ответственный или tasks.process), согласующий. */
  actor: 'author' | 'processor' | 'approver' | 'processor_or_approver';
  commentRequired: boolean;
}

/** Матрица переходов (ТЗ 2.1.29). */
export const TASK_TRANSITIONS: Record<TaskAction, TaskTransitionRule> = {
  submit: { from: ['DRAFT'], to: 'SUBMITTED', actor: 'author', commentRequired: false },
  take: { from: ['SUBMITTED'], to: 'IN_PROGRESS', actor: 'processor', commentRequired: false },
  request_info: {
    from: ['IN_PROGRESS'],
    to: 'NEEDS_INFO',
    actor: 'processor',
    commentRequired: true,
  },
  answer: { from: ['NEEDS_INFO'], to: 'IN_PROGRESS', actor: 'author', commentRequired: true },
  send_to_approval: {
    from: ['IN_PROGRESS'],
    to: 'ON_APPROVAL',
    actor: 'processor',
    commentRequired: false,
  },
  approve: { from: ['ON_APPROVAL'], to: 'DONE', actor: 'approver', commentRequired: false },
  return: { from: ['ON_APPROVAL'], to: 'IN_PROGRESS', actor: 'approver', commentRequired: true },
  complete: { from: ['IN_PROGRESS'], to: 'DONE', actor: 'processor', commentRequired: false },
  reject: {
    from: ['SUBMITTED', 'IN_PROGRESS', 'NEEDS_INFO', 'ON_APPROVAL'],
    to: 'REJECTED',
    actor: 'processor_or_approver',
    commentRequired: true,
  },
  cancel: {
    from: ['DRAFT', 'SUBMITTED', 'IN_PROGRESS', 'NEEDS_INFO'],
    to: 'CANCELLED',
    actor: 'author',
    commentRequired: true,
  },
};

/** Срок обработки по умолчанию — 2 рабочих дня (ТЗ 2.1.29). */
export const DEFAULT_TASK_DUE_BUSINESS_DAYS = 2;

export interface TaskListItem {
  id: string;
  number: string;
  kind: TaskKind;
  requestType: AccountingRequestType | null;
  title: string;
  status: TaskStatus;
  child: { id: string; fullName: string } | null;
  /** null — задача уровня организации (этап запуска франчайзи, ТЗ 2.5.17). */
  branch: { id: string; name: string } | null;
  author: { id: string; fullName: string } | null;
  assignee: { id: string; fullName: string } | null;
  dueAt: string | null;
  isOverdue: boolean;
  /** Срок приостановлен (ожидание данных). */
  isPaused: boolean;
  /** Связанная финансовая операция (появится с модулем «Финансы»). */
  financialOperationRef: string | null;
  updatedAt: string;
  createdAt: string;
}

/**
 * Подписи событий истории задачи (Замечания 30.11, 1.9). Это ЕДИНСТВЕННАЯ формулировка события:
 * статус рядом не дописывается («Отправлено», а не «Отправлена → Отправлен»). Нейтральный род, чтобы
 * подходить и задаче, и запросу. Сервер отдаёт готовую подпись в `TaskEventView.label`.
 */
export const TASK_EVENT_LABELS: Record<string, string> = {
  created: 'Создано',
  submit: 'Отправлено',
  take: 'Взято в работу',
  request_info: 'Запрошены данные',
  answer: 'Получен ответ',
  send_to_approval: 'Передано на согласование',
  approve: 'Согласовано и выполнено',
  return: 'Возвращено в работу',
  complete: 'Выполнено',
  reject: 'Отклонено',
  cancel: 'Отменено',
  comment: 'Комментарий',
  attachment: 'Добавлено вложение',
  system_created: 'Создано автоматически',
  auto_closed: 'Закрыто автоматически',
  finance_operation: 'Проведена финансовая операция',
};

/** Одна подпись события: своя формулировка действия, иначе название статуса, иначе код действия. */
export function taskEventLabel(action: string, toStatus: TaskStatus | null): string {
  return TASK_EVENT_LABELS[action] ?? (toStatus ? TASK_STATUS_LABELS[toStatus] : action);
}

export interface TaskEventView {
  id: string;
  action: string;
  /** Готовая единственная подпись события (см. TASK_EVENT_LABELS); статус рядом не показывать. */
  label: string;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  comment: string | null;
  actor: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface TaskAttachmentView {
  id: string;
  kind: TaskAttachmentKind;
  source: 'FILE' | 'CHILD_DOCUMENT' | 'GENERATED_DOCUMENT';
  /** Документ ребёнка / сформированный документ — ссылка без повторной загрузки. */
  childDocumentId: string | null;
  generatedDocumentId: string | null;
  fileName: string;
  contentType: string;
  /** Медицинский документ без права medical — имя скрыто. */
  restricted: boolean;
  addedBy: { id: string; fullName: string } | null;
  createdAt: string;
}

/**
 * Подсказка «Выполнить из запроса» (Замечания 30.11, 1.9): какое действие модуля «Финансы» применимо
 * и чем предзаполнить его окно. Задачи деньги не проводят — окно финансов проводит операцию и
 * само закрывает задачу.
 */
export type TaskOperationKind =
  'RECALCULATION' | 'REFUND' | 'DEBT_WRITE_OFF' | 'CHARGE_CORRECTION' | 'PAYMENT';
export interface TaskOperationHint {
  operation: TaskOperationKind;
  label: string;
  /** Вид корректировки/перерасчёта модуля «Финансы» (RECALC_SICK и т.п.); null — не применимо. */
  adjustmentKind:
    'RECALC_SICK' | 'RECALC_VACATION' | 'RECALC_INDIVIDUAL' | 'CORRECTION' | 'WRITE_OFF' | null;
  /** Передавать в операцию как `taskId` — она закроет задачу при проведении. */
  taskId: string;
  childId: string;
  serviceId: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  /** Строка с 2 знаками либо null. */
  amount: string | null;
  paymentRef: string | null;
  debtRef: string | null;
  /** Можно ли выполнить сейчас (задача открыта и пользователь — обработчик/согласующий). */
  available: boolean;
}

/** Предложение ответственного за запрос (Замечания 30.11, 1.9; Q-CF-13). */
export interface SuggestedAssignee {
  user: { id: string; fullName: string } | null;
  source: 'VOUCHER_ACCOUNTANT' | 'COACH_ASSIGNMENT' | null;
  /** Почему не подставлен (user = null). */
  reason:
    'NO_VOUCHER_ACCOUNTANT' | 'NO_COACH' | 'NO_ASSIGNMENT' | 'AMBIGUOUS' | 'NOT_ELIGIBLE' | null;
  message: string | null;
}

export interface TaskDetail extends TaskListItem {
  organizationId: string;
  basis: string;
  description: string | null;
  service: { id: string; title: string } | null;
  periodFrom: string | null;
  periodTo: string | null;
  amount: string | null;
  paymentRef: string | null;
  debtRef: string | null;
  submittedAt: string | null;
  pausedAt: string | null;
  closedAt: string | null;
  requiredFields: RequestField[];
  attachments: TaskAttachmentView[];
  events: TaskEventView[];
  /** Доступные текущему пользователю действия. */
  actions: TaskAction[];
  /** Выполнение финансового запроса требует операции модуля «Финансы» (ТЗ 2.1.29). */
  financeDependency: { required: boolean; connected: boolean; message: string | null };
  canComment: boolean;
  canAttach: boolean;
  /** Только для запросов в отдел учёта. */
  operationHint: TaskOperationHint | null;
}

export interface TaskStats {
  total: number;
  active: number;
  overdue: number;
  onApproval: number;
  done: number;
}

export interface CreateTaskInput {
  kind: TaskKind;
  requestType?: AccountingRequestType;
  childId?: string;
  branchId: string;
  serviceId?: string;
  title?: string;
  basis: string;
  description?: string;
  /** Не указан — подставляется автоматически (GET /tasks/suggested-assignee); иначе ошибка. */
  assigneeId?: string;
  /** Справка из медицинских документов ребёнка (SUPPORTING_DOCUMENT, без повторной загрузки). */
  supportingChildDocumentId?: string;
  periodFrom?: string;
  periodTo?: string;
  amount?: string;
  paymentRef?: string;
  debtRef?: string;
  /** Сразу отправить (иначе — черновик). */
  submit?: boolean;
}

/** Контракт будущей интеграции с модулем «Финансы» (ТЗ 2.1.29). */
export interface FinancialOperationLink {
  /** Идентификатор проведённой операции (перерасчёт, возврат, списание, распределение оплаты). */
  operationId: string;
  operationType:
    'RECALCULATION' | 'REFUND' | 'DEBT_WRITE_OFF' | 'PAYMENT_ALLOCATION' | 'CHARGE_CORRECTION';
  amount: string;
  performedAt: string;
}
