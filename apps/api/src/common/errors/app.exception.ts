import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConflictCandidate, ErrorCode, ValidationIssue } from '@izumrud/shared';

/** Исключение с машинно-читаемым кодом из единого справочника ErrorCode. */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: ValidationIssue[],
    readonly conflicts?: ConflictCandidate[],
  ) {
    super({ code, message, details, conflicts }, status);
  }

  static conflict(message: string, conflicts?: ConflictCandidate[]) {
    return new AppException('CONFLICT', message, HttpStatus.CONFLICT, undefined, conflicts);
  }

  /** 409 с уточняющим кодом (например, `PAYROLL_RUN_STALE`), чтобы клиент не разбирал текст сообщения. */
  static conflictCode(code: ErrorCode, message: string) {
    return new AppException(code, message, HttpStatus.CONFLICT);
  }

  static possibleDuplicate(message: string, conflicts: ConflictCandidate[]) {
    return new AppException(
      'POSSIBLE_DUPLICATE',
      message,
      HttpStatus.CONFLICT,
      undefined,
      conflicts,
    );
  }

  static badRequest(message: string) {
    return new AppException('BAD_REQUEST', message, HttpStatus.BAD_REQUEST);
  }

  static unauthorized(message = 'Требуется авторизация', code: ErrorCode = 'UNAUTHORIZED') {
    return new AppException(code, message, HttpStatus.UNAUTHORIZED);
  }

  static forbidden(message = 'Недостаточно прав для выполнения действия') {
    return new AppException('FORBIDDEN', message, HttpStatus.FORBIDDEN);
  }

  /** 403 с уточняющим кодом (например, `PAYROLL_SELF_ACTION_FORBIDDEN`). */
  static forbiddenCode(code: ErrorCode, message: string) {
    return new AppException(code, message, HttpStatus.FORBIDDEN);
  }

  static notFound(message = 'Ресурс не найден') {
    return new AppException('NOT_FOUND', message, HttpStatus.NOT_FOUND);
  }

  static validation(details: ValidationIssue[]) {
    return new AppException(
      'VALIDATION_ERROR',
      'Ошибка валидации входных данных',
      HttpStatus.BAD_REQUEST,
      details,
    );
  }
}
