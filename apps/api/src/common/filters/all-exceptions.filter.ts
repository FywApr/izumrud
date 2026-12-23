import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type {
  ApiErrorResponse,
  ConflictCandidate,
  ErrorCode,
  ValidationIssue,
} from '@izumrud/shared';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { AppException } from '../errors/app.exception.js';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'UNSUPPORTED_MEDIA_TYPE',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

const DEFAULT_MESSAGES: Partial<Record<ErrorCode, string>> = {
  BAD_REQUEST: 'Некорректный запрос',
  UNAUTHORIZED: 'Требуется авторизация',
  FORBIDDEN: 'Недостаточно прав для выполнения действия',
  NOT_FOUND: 'Ресурс не найден',
  CONFLICT: 'Конфликт данных',
  TOO_MANY_REQUESTS: 'Слишком много запросов, повторите позже',
  SERVICE_UNAVAILABLE: 'Сервис временно недоступен',
  INTERNAL_ERROR: 'Внутренняя ошибка сервера',
};

/**
 * Исчерпание пула соединений с БД: ожидание соединения (`pg`: «timeout exceeded when trying to connect»,
 * Prisma P2024) или старт интерактивной транзакции (P2028 «Unable to start a transaction in the given time»).
 * Это перегрузка, а не ошибка сервера: клиенту — 503 с просьбой повторить, а не 500.
 */
const POOL_TIMEOUT_PATTERN =
  /timeout exceeded when trying to connect|Unable to start a transaction in the given time|Timed out fetching a new connection from the connection pool/i;

export function isDbPoolTimeout(exception: unknown): boolean {
  let current: unknown = exception;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (current instanceof Prisma.PrismaClientKnownRequestError && current.code === 'P2024')
      return true;
    const message = current instanceof Error ? current.message : '';
    if (POOL_TIMEOUT_PATTERN.test(message)) return true;
    current = current instanceof Error ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export const DB_OVERLOADED_MESSAGE =
  'Сервер перегружен: не удалось получить соединение с базой данных. Повторите запрос через несколько секунд';

interface Normalized {
  status: number;
  code: ErrorCode;
  message: string;
  details?: ValidationIssue[];
  conflicts?: ConflictCandidate[];
}

/**
 * Единый формат ошибок API (см. docs/api-conventions.md).
 * Для 5xx клиенту не раскрываются детали, полная информация пишется в лог с requestId.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const normalized = this.normalize(exception);
    const requestId = typeof request.id === 'string' ? request.id : undefined;

    if (normalized.status >= 500) {
      this.logger.error(
        { err: exception, requestId, path: request.path },
        'Необработанная ошибка при выполнении запроса',
      );
    }

    const body: ApiErrorResponse = {
      statusCode: normalized.status,
      code: normalized.code,
      message: normalized.message,
      ...(normalized.details ? { details: normalized.details } : {}),
      ...(normalized.conflicts ? { conflicts: normalized.conflicts } : {}),
      ...(requestId ? { requestId } : {}),
      timestamp: new Date().toISOString(),
      path: request.path,
    };

    if (!response.headersSent) {
      if (normalized.status === HttpStatus.SERVICE_UNAVAILABLE && isDbPoolTimeout(exception))
        response.setHeader('Retry-After', '3');
      response.status(normalized.status).json(body);
    }
  }

  private normalize(exception: unknown): Normalized {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        ...(exception.details ? { details: exception.details } : {}),
        ...(exception.conflicts ? { conflicts: exception.conflicts } : {}),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
      return { status, code, message: this.messageFrom(exception, code) };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        return {
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT',
          message: 'Запись с такими данными уже существует',
        };
      }
      if (exception.code === 'P2025') {
        return { status: HttpStatus.NOT_FOUND, code: 'NOT_FOUND', message: 'Ресурс не найден' };
      }
    }

    if (isDbPoolTimeout(exception)) {
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'SERVICE_UNAVAILABLE',
        message: DB_OVERLOADED_MESSAGE,
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: DEFAULT_MESSAGES.INTERNAL_ERROR ?? 'Internal error',
    };
  }

  private messageFrom(exception: HttpException, code: ErrorCode): string {
    const status = exception.getStatus();
    // Для 5xx не раскрываем внутренние сообщения.
    if (status >= 500) return DEFAULT_MESSAGES[code] ?? 'Внутренняя ошибка сервера';
    const payload = exception.getResponse();
    if (typeof payload === 'string') return payload;
    if (payload && typeof payload === 'object' && 'message' in payload) {
      const message = (payload as { message: unknown }).message;
      if (typeof message === 'string') return message;
    }
    return DEFAULT_MESSAGES[code] ?? exception.message;
  }
}
