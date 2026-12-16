import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_PASSWORD_CHANGE_REQUIRED_KEY } from '../../common/decorators/allow-password-change.decorator.js';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { AppException } from '../../common/errors/app.exception.js';
import { UsersService } from '../users/users.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

function extractBearer(request: Request): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const [scheme, token, ...rest] = header.split(' ');
  if (rest.length > 0 || scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

/**
 * Глобальный guard аутентификации. Проверяет подпись/срок access JWT, активность
 * пользователя и неотозванность семейства сессий (logout действует немедленно).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const token = extractBearer(request);
    if (!token) throw AppException.unauthorized();

    const payload = await this.tokens.verifyAccessToken(token);
    if (!payload) throw AppException.unauthorized('Access token недействителен или истёк');

    const [user, sessionActive] = await Promise.all([
      this.users.findActiveById(payload.sub),
      this.sessions.isFamilyActive(payload.sid, payload.sub),
    ]);
    if (!user || !sessionActive) throw AppException.unauthorized('Сессия завершена');

    if (
      user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      throw new AppException(
        'PASSWORD_CHANGE_REQUIRED',
        'Необходимо сменить временный пароль',
        HttpStatus.FORBIDDEN,
      );
    }

    request.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      sessionId: payload.sid,
    };
    return true;
  }
}
