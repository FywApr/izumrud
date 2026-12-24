/**
 * Контракты интеграции с внешней CRM (ТЗ 2.4.4, 2.4.5; фаза B12).
 * Только AmoCRM; BITRIX24 — зарезервированный слот (ТЗ 2.4.4: следующий этап, адаптер не разрабатывается).
 * Секреты (токены, секрет webhook) API не возвращает: только признаки «задано / не задано».
 */

export const CRM_PROVIDERS = ['AMOCRM', 'BITRIX24'] as const;
export type CrmProvider = (typeof CRM_PROVIDERS)[number];
/** Провайдеры, для которых есть адаптер. */
export const CRM_SUPPORTED_PROVIDERS = [
  'AMOCRM',
  'BITRIX24',
] as const satisfies readonly CrmProvider[];

export const CRM_CONNECTION_STATUSES = [
  'NOT_CONNECTED',
  'CONFIGURED',
  'CONNECTED',
  'ERROR',
  'DISABLED',
] as const;
export type CrmConnectionStatus = (typeof CRM_CONNECTION_STATUSES)[number];

export const CRM_CONNECTION_STATUS_LABELS: Record<CrmConnectionStatus, string> = {
  NOT_CONNECTED: 'Интеграция не подключена',
  CONFIGURED: 'Настроено, соединение не проверено',
  CONNECTED: 'Подключено',
  ERROR: 'Ошибка соединения',
  DISABLED: 'Отключено',
};

export const CRM_EVENT_STATUSES = [
  'PENDING',
  'PROCESSING',
  'SENT',
  'FAILED_RETRY',
  'FAILED',
  'NOT_CONNECTED',
  'CANCELLED',
] as const;
export type CrmEventStatus = (typeof CRM_EVENT_STATUSES)[number];

export const CRM_EVENT_STATUS_LABELS: Record<CrmEventStatus, string> = {
  PENDING: 'В очереди',
  PROCESSING: 'Отправляется',
  SENT: 'Передано в CRM',
  FAILED_RETRY: 'Временная ошибка, будет повтор',
  FAILED: 'Ошибка',
  NOT_CONNECTED: 'Интеграция не подключена',
  CANCELLED: 'Отменено',
};

/** Статусы, из которых доступен ручной повтор (ТЗ 2.4.5). */
export const CRM_RETRYABLE_STATUSES = [
  'FAILED_RETRY',
  'FAILED',
  'NOT_CONNECTED',
] as const satisfies readonly CrmEventStatus[];

/** События учёта, передаваемые в CRM (ТЗ 2.4.4). */
export const CRM_DOMAIN_EVENT_KINDS = [
  'TRIAL_BOOKED',
  'TRIAL_ATTENDANCE',
  'TRIAL_FEEDBACK',
  'FIRST_SALE',
] as const;
/** Действия рабочего места администратора (ТЗ 2.4.2, 2.4.5). */
export const CRM_ACTION_KINDS = ['CALL', 'MESSAGE', 'CONGRATULATE'] as const;
export type CrmActionKind = (typeof CRM_ACTION_KINDS)[number];
/** Рассылки через каналы CRM — только явным действием с предпросмотром получателей (ТЗ 2.4.5). */
export const CRM_BULK_KINDS = ['PAYMENT_REMINDER', 'LEAVE_REASON_SURVEY'] as const;
export type CrmBulkKind = (typeof CRM_BULK_KINDS)[number];

/** Опрос NPS по завершённому событию плановой заботы (ТЗ 2.4.2) — только через каналы CRM (B10). */
export const CRM_CARE_KINDS = ['NPS_SURVEY'] as const;

export const CRM_EVENT_KINDS = [
  ...CRM_DOMAIN_EVENT_KINDS,
  ...CRM_ACTION_KINDS,
  ...CRM_BULK_KINDS,
  ...CRM_CARE_KINDS,
] as const;
export type CrmEventKind = (typeof CRM_EVENT_KINDS)[number];

export const CRM_EVENT_KIND_LABELS: Record<CrmEventKind, string> = {
  TRIAL_BOOKED: 'Запись на пробное',
  TRIAL_ATTENDANCE: 'Посещение пробного',
  TRIAL_FEEDBACK: 'Обратная связь тренера',
  FIRST_SALE: 'Первая продажа',
  CALL: 'Позвонить',
  MESSAGE: 'Написать',
  CONGRATULATE: 'Поздравить',
  PAYMENT_REMINDER: 'Напоминание об оплате',
  LEAVE_REASON_SURVEY: 'Запрос причины ухода',
  NPS_SURVEY: 'Опрос NPS',
};

/** Максимум получателей одной рассылки (защита от случайной массовой отправки). */
export const CRM_BULK_MAX_RECIPIENTS = 200;

export interface CrmConnectionView {
  organizationId: string;
  provider: CrmProvider;
  status: CrmConnectionStatus;
  statusLabel: string;
  baseUrl: string | null;
  /** Секреты не возвращаются — только признак наличия. */
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  /** Путь входящего webhook (без секрета); null — подключение ещё не создано. */
  webhookPath: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
  /** Ключ шифрования секретов задан на сервере (иначе сохранить доступы нельзя). */
  secretStorageAvailable: boolean;
}

/** Индикатор соединения (ТЗ 2.4.5) — без текста ошибки и секретов. */
export interface CrmStatusView {
  organizationId: string;
  provider: CrmProvider;
  /** Основной CRM-провайдер организации (Б1): BITRIX24 | AMOCRM | NONE. */
  primaryProvider?: 'BITRIX24' | 'AMOCRM' | 'NONE';
  status: CrmConnectionStatus;
  statusLabel: string;
  lastSuccessAt: string | null;
  /** Событий в ожидании/повторе/ошибке. */
  pendingCount: number;
  failedCount: number;
}

export interface CrmCheckResult {
  status: CrmConnectionStatus;
  statusLabel: string;
  ok: boolean;
  error: string | null;
  checkedAt: string;
}

export interface CrmEventView {
  id: string;
  organizationId: string;
  branchId: string | null;
  provider: CrmProvider;
  kind: string;
  kindLabel: string;
  entityType: string;
  entityId: string | null;
  childId: string | null;
  status: CrmEventStatus;
  statusLabel: string;
  attempts: number;
  nextAttemptAt: string | null;
  externalId: string | null;
  lastError: string | null;
  requestedById: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CrmLogEntryView {
  id: string;
  organizationId: string;
  branchId: string | null;
  provider: CrmProvider | null;
  action: string;
  kind: string | null;
  externalId: string | null;
  status: string;
  error: string | null;
  actorId: string | null;
  outboxEventId: string | null;
  inboundEventId: string | null;
  createdAt: string;
}

/** Результат действия «Позвонить / Написать / Поздравить» и рассылки — честный статус, без имитации. */
export interface CrmActionResult {
  event: CrmEventView;
  /** Повторный запрос с тем же requestKey вернул ранее созданное событие. */
  duplicate: boolean;
  message: string;
}

export interface CrmBulkRecipientView {
  childId: string;
  childName: string;
  organizationId: string;
  branchId: string | null;
  eligible: boolean;
  /** Причина исключения из рассылки (вне области доступа, архив и т. п.). */
  reason: string | null;
}

export interface CrmOrganizationConnectionState {
  organizationId: string;
  status: CrmConnectionStatus;
  statusLabel: string;
}

export interface CrmBulkPreview {
  kind: CrmBulkKind;
  /** Статус подключения по каждой организации получателей. */
  connections: CrmOrganizationConnectionState[];
  recipients: CrmBulkRecipientView[];
  eligibleCount: number;
}

export interface CrmBulkResult {
  kind: CrmBulkKind;
  created: number;
  duplicates: number;
  skipped: number;
  connections: CrmOrganizationConnectionState[];
  message: string;
  events: CrmEventView[];
}

/** Данные лида из CRM — только для показа при записи на пробное; системой не сохраняются. */
export interface CrmLeadLookupResult {
  status: 'FOUND' | 'NOT_FOUND' | 'NOT_CONNECTED' | 'ERROR';
  message: string;
  lead: {
    externalId: string;
    name: string | null;
    contacts: { name: string | null; phones: string[] }[];
  } | null;
  /** Ребёнок, уже связанный с лидом (external_references). */
  linkedChildId: string | null;
}

export interface CrmLeadLinkView {
  childId: string;
  provider: CrmProvider;
  leadExternalId: string;
  createdAt: string;
}

export interface CrmWebhookSecretResult {
  /** Показывается один раз; сервер хранит только хэш. */
  secret: string;
  webhookPath: string;
}
