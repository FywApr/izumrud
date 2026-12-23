/**
 * Единый реестр интеграций (ТЗ 2.5.15; ADR-074). Контракты API. Секреты не возвращаются никогда:
 * только имена заданных ключей и признак «задано».
 */

export const REGISTRY_PROVIDERS = [
  'AMOCRM',
  'BITRIX24',
  'KASPI',
  'HALYK',
  'GOOGLE_DRIVE',
  'FRANCHISE_API',
] as const;
export type RegistryProvider = (typeof REGISTRY_PROVIDERS)[number];

export const REGISTRY_PROVIDER_KINDS = ['CRM', 'BANK', 'STORAGE', 'API'] as const;
export type RegistryProviderKind = (typeof REGISTRY_PROVIDER_KINDS)[number];

/** Статусы реестра. `ACTIVE` = последняя проверка/доставка успешна (в CRM — `CONNECTED`). */
export const REGISTRY_STATUSES = [
  'NOT_CONNECTED',
  'CONFIGURED',
  'ACTIVE',
  'ERROR',
  'DISABLED',
] as const;
export type RegistryStatus = (typeof REGISTRY_STATUSES)[number];

export const REGISTRY_STATUS_LABELS: Record<RegistryStatus, string> = {
  NOT_CONNECTED: 'Интеграция не подключена',
  CONFIGURED: 'Настроено, соединение не подтверждено',
  ACTIVE: 'Активна',
  ERROR: 'Ошибка',
  DISABLED: 'Отключена',
};

export interface RegistryProviderInfo {
  code: RegistryProvider;
  kind: RegistryProviderKind;
  label: string;
  /** Есть ли рабочий адаптер. Без адаптера «проверка соединения» возвращает NOT_AVAILABLE. */
  adapterImplemented: boolean;
  /** Почему адаптера нет (ТЗ 2.5.15: только при наличии документации, доступов и тестовых окружений). */
  unavailableReason: string | null;
  /** Куда вести настройку, если у провайдера свой раздел (AmoCRM, API франчайзи). */
  configurePath: string | null;
}

export const REGISTRY_PROVIDER_CATALOG: readonly RegistryProviderInfo[] = [
  {
    code: 'AMOCRM',
    kind: 'CRM',
    label: 'AmoCRM',
    adapterImplemented: true,
    unavailableReason: null,
    configurePath: '/integrations/crm',
  },
  {
    code: 'BITRIX24',
    kind: 'CRM',
    label: 'Bitrix24',
    adapterImplemented: false,
    unavailableReason: 'ТЗ 2.4.4: Bitrix24 — следующий этап; адаптер не разрабатывается',
    configurePath: null,
  },
  {
    code: 'KASPI',
    kind: 'BANK',
    label: 'Kaspi',
    adapterImplemented: false,
    unavailableReason: 'Нет согласованного API, документации и тестового окружения (ТЗ 2.5.15)',
    configurePath: null,
  },
  {
    code: 'HALYK',
    kind: 'BANK',
    label: 'Halyk',
    adapterImplemented: false,
    unavailableReason: 'Нет согласованного API, документации и тестового окружения (ТЗ 2.5.15)',
    configurePath: null,
  },
  {
    code: 'GOOGLE_DRIVE',
    kind: 'STORAGE',
    label: 'Google Drive',
    adapterImplemented: false,
    unavailableReason: 'Нет доступов заказчика (ТЗ 2.5.14, Q-INT-01a)',
    configurePath: null,
  },
  {
    code: 'FRANCHISE_API',
    kind: 'API',
    label: 'API для CRM франчайзи',
    adapterImplemented: true,
    unavailableReason: null,
    configurePath: '/integrations/api-clients',
  },
];

export interface RegistrySecretKeyView {
  key: string;
  set: true;
  /** Всегда маска; значение не возвращается. */
  masked: '********';
}

export interface RegistryEntryView {
  organizationId: string;
  provider: RegistryProvider;
  kind: RegistryProviderKind;
  label: string;
  status: RegistryStatus;
  statusLabel: string;
  adapterImplemented: boolean;
  unavailableReason: string | null;
  configurePath: string | null;
  baseUrl: string | null;
  settings: Record<string, string | number | boolean>;
  secrets: RegistrySecretKeyView[];
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** События очереди CRM по статусам (только для AMOCRM). */
  queue: { pending: number; failedRetry: number; dead: number } | null;
}

export interface RegistryCheckResult {
  provider: RegistryProvider;
  /** NOT_AVAILABLE — адаптера нет или нет доступов; проверка не имитируется. */
  state: 'OK' | 'ERROR' | 'NOT_AVAILABLE';
  status: RegistryStatus;
  message: string;
  checkedAt: string;
}

export interface RegistryLogRow {
  id: string;
  organizationId: string;
  provider: RegistryProvider | null;
  action: string;
  kind: string | null;
  status: string;
  error: string | null;
  externalId: string | null;
  outboxEventId: string | null;
  createdAt: string;
}

export interface QueueCountsView {
  name: string;
  counts: Record<'waiting' | 'active' | 'delayed' | 'failed' | 'completed', number>;
  isPaused: boolean;
}

export interface QueueMonitorView {
  /** BullMQ-очереди приложения (Redis). */
  bullQueues: QueueCountsView[];
  /** Очередь исходящих событий CRM (outbox в PostgreSQL) по статусам. */
  crmOutbox: Record<string, number>;
  /** События в конечной ошибке (dead): нужен ручной повтор. */
  deadEvents: {
    id: string;
    organizationId: string;
    provider: RegistryProvider;
    kind: string;
    attempts: number;
    lastError: string | null;
    updatedAt: string;
  }[];
  generatedAt: string;
}
