import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppConfig } from '../../config/app-config.service.js';

export const JWT_ISSUER = 'izumrud-api';
export const JWT_AUDIENCE = 'izumrud-web';

export interface AccessTokenPayload {
  /** ID пользователя. */
  sub: string;
  /** ID семейства refresh-сессий: при его отзыве access token перестаёт приниматься. */
  sid: string;
}

/** Короткоживущий access JWT (HS256). Разрешения в токен не кладутся — они читаются из БД. */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfig,
  ) {}

  get accessTtlSeconds(): number {
    return this.config.get('JWT_ACCESS_TTL_SECONDS');
  }

  signAccessToken(payload: AccessTokenPayload): Promise<string> {
    return this.jwt.signAsync(
      { sid: payload.sid },
      {
        subject: payload.sub,
        expiresIn: this.accessTtlSeconds,
      },
    );
  }

  /** Возвращает payload или null, если токен невалиден/просрочен. */
  async verifyAccessToken(token: string): Promise<AccessTokenPayload | null> {
    try {
      const decoded = await this.jwt.verifyAsync<{ sub?: unknown; sid?: unknown }>(token);
      if (typeof decoded.sub !== 'string' || typeof decoded.sid !== 'string') return null;
      return { sub: decoded.sub, sid: decoded.sid };
    } catch {
      return null;
    }
  }
}
