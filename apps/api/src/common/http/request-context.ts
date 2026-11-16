import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AppException } from '../errors/app.exception.js';

/** Аутентифицированный пользователь, прикреплённый к запросу JwtAuthGuard. */
export interface RequestUser {
  id: string;
  email: string;
  fullName: string;
  /** Идентификатор семейства refresh-сессий (claim `sid`). */
  sessionId: string;
}

/** Метаданные клиента для аудита и сессий. */
export interface ClientInfo {
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

export function getClientInfo(request: Request): ClientInfo {
  const userAgent = request.headers['user-agent'];
  return {
    ipAddress: request.ip ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : null,
    requestId: typeof request.id === 'string' ? request.id : null,
  };
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): RequestUser => {
    const request = ctx.switchToHttp().getRequest<Request>();
    if (!request.user) {
      throw AppException.unauthorized();
    }
    return request.user;
  },
);

export const Client = createParamDecorator((_: unknown, ctx: ExecutionContext): ClientInfo =>
  getClientInfo(ctx.switchToHttp().getRequest<Request>()),
);
