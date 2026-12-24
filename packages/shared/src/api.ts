/** Единый формат ошибки API (см. docs/api-conventions.md). */
export const ERROR_CODES = [
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'SESSION_EXPIRED',
  'CSRF_TOKEN_INVALID',
  'FORBIDDEN',
  'PASSWORD_CHANGE_REQUIRED',
  'NOT_FOUND',
  'CONFLICT',
  'POSSIBLE_DUPLICATE',
  /** Ключ повтора формы уже использован с другими параметрами операции (409). */
  'IDEMPOTENCY_KEY_REUSED',
  // Зарплата (409, ADR-057): машинно-читаемые причины конфликта.
  /** Расчёт/переход периода уже выполняется другим запросом — повторить позже. */
  'PAYROLL_RUN_IN_PROGRESS',
  /** Исходные данные (настройки, разовые, корректировки, утверждённые периоды) изменились после расчёта — перезапустить. */
  'PAYROLL_RUN_STALE',
  /** Нет завершённого расчёта периода. */
  'PAYROLL_RUN_REQUIRED',
  /** В расчёте есть нерешённые строки (ставка не задана и т. п.). */
  'PAYROLL_UNRESOLVED_LINES',
  /** Период не в нужном статусе для действия (запуск, передача, утверждение, возврат, разовые, корректировки). */
  'PAYROLL_PERIOD_LOCKED',
  /** Выплата/отмена недоступна: период не утверждён, уже выплачен, ведомость не актуальна или выплата уже отменена. */
  'PAYROLL_PAYOUT_NOT_ALLOWED',
  /** Σ выплат превысила бы «К выплате» (или «К выплате» ≤ 0). */
  'PAYROLL_PAYOUT_LIMIT_EXCEEDED',
  /** 403: разделение обязанностей — действие над собственной ведомостью/выплатой (разовые, корректировки, выплаты, утверждение). */
  'PAYROLL_SELF_ACTION_FORBIDDEN',
  /** 403: утверждающий период совпадает с тем, кто передал его на утверждение (решение ожидает подтверждения, Q-SEC-01). */
  'PAYROLL_SELF_APPROVAL_FORBIDDEN',
  /** Ключ идемпотентности уже использован для другой операции. */
  'IDEMPOTENCY_KEY_REUSED',
  /** Нет действующего шаблона документа нужного типа (расчётный лист, документы на разряд). */
  'TEMPLATE_NOT_UPLOADED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  /** 409: ограниченный режим франчайзи (просрочен обязательный отчёт): создание филиала и запуск процессов пакета заблокированы. */
  'FRANCHISE_RESTRICTED',
  'TOO_MANY_REQUESTS',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ValidationIssue {
  field: string;
  messages: string[];
}

/** Кандидат-дубликат (только из области доступа пользователя). */
export interface ConflictCandidate {
  id: string;
  label: string;
  description?: string;
}

export interface ApiErrorResponse {
  statusCode: number;
  code: ErrorCode;
  message: string;
  details?: ValidationIssue[];
  conflicts?: ConflictCandidate[];
  requestId?: string;
  timestamp: string;
  path: string;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  items: T[];
  meta: PageMeta;
}

export const PAGINATION_DEFAULTS = { page: 1, pageSize: 20, maxPageSize: 100 } as const;
