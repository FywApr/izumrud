import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode, ValidationIssue } from '@izumrud/shared';

/** Исключение с машинно-читаемым кодом из единого справочника ErrorCode. */
export class AppException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    message: string,
    status: HttpStatus,
    readonly details?: ValidationIssue[],
  ) {
    super({ code, message, details }, status);
  }

  static unauthorized(message = 'Требуется авторизация', code: ErrorCode = 'UNAUTHORIZED') {
    return new AppException(code, message, HttpStatus.UNAUTHORIZED);
  }

  static forbidden(message = 'Недостаточно прав для выполнения действия') {
    return new AppException('FORBIDDEN', message, HttpStatus.FORBIDDEN);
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
