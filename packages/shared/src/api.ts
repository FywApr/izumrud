/** Единый формат ошибки API (см. docs/api-conventions.md). */
export const ERROR_CODES = [
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'INVALID_CREDENTIALS',
  'SESSION_EXPIRED',
  'CSRF_TOKEN_INVALID',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'POSSIBLE_DUPLICATE',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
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
