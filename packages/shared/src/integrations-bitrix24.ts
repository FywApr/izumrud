/**
 * Bitrix24 как основной CRM и создание карточки ребёнка по вебхуку (доработки 17.12.2026, Б1/Б2; Q-FB17-27).
 * Секреты (REST-вебхук, токен приложения) API не возвращает: только признаки «задано / не задано».
 * Реальный портал не подключён — до ввода доступов статус «Не подключено».
 */

export const PRIMARY_CRM_PROVIDERS = ['BITRIX24', 'AMOCRM', 'NONE'] as const;
export type PrimaryCrmProvider = (typeof PRIMARY_CRM_PROVIDERS)[number];

export const PRIMARY_CRM_PROVIDER_LABELS: Record<PrimaryCrmProvider, string> = {
  BITRIX24: 'Битрикс24',
  AMOCRM: 'AmoCRM',
  NONE: 'Не используется',
};

export const BITRIX24_ENTITY_TYPES = ['LEAD', 'DEAL', 'CONTACT'] as const;
export type Bitrix24EntityType = (typeof BITRIX24_ENTITY_TYPES)[number];

/** События Битрикс24, которые можно включить (имена — как в исходящем вебхуке портала). */
export const BITRIX24_EVENT_TYPES = [
  'ONCRMLEADADD',
  'ONCRMLEADUPDATE',
  'ONCRMDEALADD',
  'ONCRMDEALUPDATE',
  'ONCRMCONTACTADD',
  'ONCRMCONTACTUPDATE',
] as const;
export type Bitrix24EventType = (typeof BITRIX24_EVENT_TYPES)[number];

export const BITRIX24_EVENT_ENTITY: Record<Bitrix24EventType, Bitrix24EntityType> = {
  ONCRMLEADADD: 'LEAD',
  ONCRMLEADUPDATE: 'LEAD',
  ONCRMDEALADD: 'DEAL',
  ONCRMDEALUPDATE: 'DEAL',
  ONCRMCONTACTADD: 'CONTACT',
  ONCRMCONTACTUPDATE: 'CONTACT',
};

/** События, включённые по умолчанию (создание лида/сделки/контакта; обновление — по выбору администратора). */
export const BITRIX24_DEFAULT_EVENT_TYPES: Bitrix24EventType[] = ['ONCRMLEADADD'];

/** Статусы создаваемой карточки (ТЗ 2.1.1; по умолчанию «Пробное занятие»). */
export const BITRIX24_CHILD_STATUSES = ['TRIAL', 'ONBOARDING', 'COLD'] as const;
export type Bitrix24ChildStatus = (typeof BITRIX24_CHILD_STATUSES)[number];

export const BITRIX24_SETTINGS_VERSION = 1;

/**
 * Соответствие полей: значение — код поля Битрикс24 (`LAST_NAME`, `UF_CRM_...`, `PHONE`).
 * Префикс `contact.` читает поле связанного контакта (`contact.PHONE`). Пусто/null — поле не используется.
 */
export interface Bitrix24FieldMapping {
  childFullName: string | null;
  childLastName: string | null;
  childFirstName: string | null;
  childMiddleName: string | null;
  childBirthDate: string | null;
  childIin: string | null;
  parentFullName: string | null;
  parentLastName: string | null;
  parentFirstName: string | null;
  parentPhone: string | null;
  comment: string | null;
}

export const BITRIX24_MAPPING_KEYS = [
  'childFullName',
  'childLastName',
  'childFirstName',
  'childMiddleName',
  'childBirthDate',
  'childIin',
  'parentFullName',
  'parentLastName',
  'parentFirstName',
  'parentPhone',
  'comment',
] as const satisfies readonly (keyof Bitrix24FieldMapping)[];

export interface Bitrix24BranchMapping {
  /** Код поля Битрикс24, по значению которого определяется филиал. */
  field: string | null;
  /** Значение поля Битрикс24 → id филиала организации. */
  map: Record<string, string>;
  /** Филиал, если значение поля не найдено в соответствии; null — карточка не создаётся. */
  defaultBranchId: string | null;
}

export interface Bitrix24Settings {
  /** Версия формата; номер правки — `revision`. */
  version: number;
  revision: number;
  eventTypes: Bitrix24EventType[];
  mapping: Bitrix24FieldMapping;
  branch: Bitrix24BranchMapping;
  childDefaultStatus: Bitrix24ChildStatus;
}

/** Состояние подключения Битрикс24 (статусы — как у CRM). */
export const BITRIX24_STATUS_LABELS = {
  NOT_CONNECTED: 'Не подключено',
  CONFIGURED: 'Настроено, не проверено',
  CONNECTED: 'Подключено',
  ERROR: 'Ошибка соединения',
  DISABLED: 'Отключено',
} as const;
export type Bitrix24ConnectionStatus = keyof typeof BITRIX24_STATUS_LABELS;

export interface Bitrix24ConnectionView {
  organizationId: string;
  connectionId: string | null;
  primaryProvider: PrimaryCrmProvider;
  status: Bitrix24ConnectionStatus;
  statusLabel: string;
  /** Адрес портала (не секрет), например https://portal.bitrix24.kz. */
  portalUrl: string | null;
  /** Секреты не возвращаются — только признак наличия. */
  hasRestWebhookUrl: boolean;
  hasApplicationToken: boolean;
  /** Что ещё нужно для подключения (`restWebhookUrl`, `applicationToken`, `mapping`, `branch`). */
  missing: string[];
  /** Путь входящего вебхука (без секрета); null — подключение ещё не создано. */
  webhookPath: string | null;
  settings: Bitrix24Settings;
  /** Замечания к соответствию полей (пусто — готово к приёму событий). */
  settingsIssues: string[];
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** Ключ шифрования секретов задан на сервере (иначе сохранить REST-вебхук нельзя). */
  secretStorageAvailable: boolean;
  /** Счётчики очереди обработки входящих событий. */
  counters: { queued: number; failed: number; processed: number };
}

export interface Bitrix24PrimaryProviderView {
  organizationId: string;
  primaryProvider: PrimaryCrmProvider;
  primaryProviderLabel: string;
  providers: {
    provider: 'BITRIX24' | 'AMOCRM';
    status: string;
    statusLabel: string;
  }[];
}

export const BITRIX24_INBOUND_STATUSES = [
  'RECEIVED',
  'PROCESSING',
  'PROCESSED',
  'IGNORED',
  'FAILED_RETRY',
  'FAILED',
] as const;
export type Bitrix24InboundStatus = (typeof BITRIX24_INBOUND_STATUSES)[number];

export const BITRIX24_INBOUND_STATUS_LABELS: Record<Bitrix24InboundStatus, string> = {
  RECEIVED: 'Принято, в очереди',
  PROCESSING: 'Обрабатывается',
  PROCESSED: 'Обработано',
  IGNORED: 'Пропущено',
  FAILED_RETRY: 'Ошибка, будет повтор',
  FAILED: 'Ошибка, нужна проверка',
};

export const BITRIX24_RESULT_ACTIONS = ['CREATED', 'UPDATED', 'LINKED', 'SKIPPED'] as const;
export type Bitrix24ResultAction = (typeof BITRIX24_RESULT_ACTIONS)[number];

export const BITRIX24_RESULT_LABELS: Record<Bitrix24ResultAction, string> = {
  CREATED: 'Карточка создана',
  UPDATED: 'Карточка обновлена',
  LINKED: 'Связано с существующей карточкой',
  SKIPPED: 'Без изменений',
};

export interface Bitrix24InboundItemView {
  id: string;
  organizationId: string;
  eventType: string;
  entityType: Bitrix24EntityType | null;
  entityExternalId: string | null;
  status: Bitrix24InboundStatus;
  statusLabel: string;
  attempts: number;
  resultAction: Bitrix24ResultAction | null;
  resultLabel: string | null;
  childId: string | null;
  error: string | null;
  receivedAt: string;
  lastAttemptAt: string | null;
  processedAt: string | null;
  /** Доступен ручной повтор (конечная ошибка). */
  canRerun: boolean;
}

export interface Bitrix24JournalEntryView {
  id: string;
  organizationId: string;
  action: string;
  actionLabel: string;
  kind: string | null;
  externalId: string | null;
  status: string;
  error: string | null;
  inboundEventId: string | null;
  actorId: string | null;
  createdAt: string;
}

/** Шаги журнала Битрикс24 (`integration_log.action`). */
export const BITRIX24_JOURNAL_ACTIONS = {
  BITRIX24_REJECTED: 'Отклонено: неверный токен',
  BITRIX24_VERIFIED: 'Источник подтверждён',
  BITRIX24_RECEIVED: 'Событие принято в очередь',
  BITRIX24_DUPLICATE: 'Повторная доставка (дубль)',
  BITRIX24_SKIPPED: 'Пропущено',
  BITRIX24_CREATED: 'Карточка создана',
  BITRIX24_UPDATED: 'Карточка обновлена',
  BITRIX24_LINKED: 'Связано с существующей карточкой',
  BITRIX24_RETRY: 'Ошибка, назначен повтор',
  BITRIX24_FAILED: 'Ошибка обработки',
  BITRIX24_RERUN: 'Ручной повтор',
  BITRIX24_SETTINGS_UPDATED: 'Настройки изменены',
  BITRIX24_PRIMARY_CHANGED: 'Сменён основной CRM-провайдер',
} as const;

export interface Bitrix24DryRunCard {
  child: {
    lastName: string;
    firstName: string;
    middleName: string | null;
    birthDate: string;
    /** ИИН в ответ не возвращается: только признак. */
    hasIin: boolean;
    comment: string | null;
  };
  parent: { lastName: string; firstName: string; middleName: string | null; phone: string };
  branchId: string;
  status: Bitrix24ChildStatus;
}

export type Bitrix24DryRunVerdict =
  'WOULD_CREATE' | 'WOULD_UPDATE' | 'WOULD_LINK' | 'NEEDS_REVIEW' | 'REJECTED';

export interface Bitrix24DryRunResult {
  verdict: Bitrix24DryRunVerdict;
  /** Причина отказа / ручной проверки; null для успешных вердиктов. */
  reason: string | null;
  reasonCode: string | null;
  card: Bitrix24DryRunCard | null;
  /** Как найден существующий ребёнок (только при WOULD_UPDATE / WOULD_LINK / NEEDS_REVIEW). */
  matchedBy: 'EXTERNAL_LINK' | 'IIN' | 'PARENT_PHONE_NAME' | 'NAME_BIRTHDATE' | null;
  matchedChildId: string | null;
  /** Запись в БД не выполнялась. */
  written: false;
}

export const BITRIX24_REASON_CODES = [
  'NO_PARENT_PHONE',
  'NO_PARENT_NAME',
  'NO_CHILD_NAME',
  'NO_BIRTH_DATE',
  'BAD_BIRTH_DATE',
  'BAD_IIN',
  'NO_BRANCH',
  'INVALID_FIELDS',
  'POSSIBLE_DUPLICATE',
  'ARCHIVED_MATCH',
] as const;
export type Bitrix24ReasonCode = (typeof BITRIX24_REASON_CODES)[number];
