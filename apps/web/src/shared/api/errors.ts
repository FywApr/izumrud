import { isAxiosError } from 'axios';
import type { ApiErrorResponse, ErrorCode } from '@izumrud/shared';

/** Ошибка API в нормализованном виде (единый формат ApiErrorResponse). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly requestId?: string,
    readonly details?: ApiErrorResponse['details'],
    readonly conflicts?: ApiErrorResponse['conflicts'],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorResponse {
  return typeof value === 'object' && value !== null && 'code' in value && 'statusCode' in value;
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isAxiosError(error)) {
    const body: unknown = error.response?.data;
    if (error.response && isApiErrorBody(body)) {
      return new ApiError(
        body.statusCode,
        body.code,
        body.message,
        body.requestId,
        body.details,
        body.conflicts,
      );
    }
    if (error.response) {
      return new ApiError(error.response.status, 'INTERNAL_ERROR', error.message);
    }
    return new ApiError(0, 'NETWORK_ERROR', 'Сервер недоступен');
  }
  return new ApiError(
    0,
    'INTERNAL_ERROR',
    error instanceof Error ? error.message : 'Unknown error',
  );
}

/** Сообщение сервера для 4xx (кроме 401) — его можно показать пользователю как есть (AppException). */
export function clientErrorMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  const e = toApiError(error);
  return e.status >= 400 && e.status < 500 && e.status !== 401 && e.message ? e.message : undefined;
}
