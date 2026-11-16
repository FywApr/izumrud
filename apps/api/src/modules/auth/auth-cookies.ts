import { randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { AUTH_COOKIES, CSRF_HEADER } from '@izumrud/shared';
import type { CookieOptions, Request, Response } from 'express';
import { AppException } from '../../common/errors/app.exception.js';

/** Refresh cookie видна только auth-endpoints. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

interface CookieSettings {
  secure: boolean;
}

function baseOptions(settings: CookieSettings): CookieOptions {
  return { secure: settings.secure, sameSite: 'strict' };
}

/**
 * Устанавливает HttpOnly refresh cookie и читаемую JS CSRF-cookie (double submit).
 * Токены никогда не возвращаются в теле ответа и не сохраняются клиентом в localStorage.
 */
export function setSessionCookies(
  response: Response,
  refreshToken: string,
  expiresAt: Date,
  settings: CookieSettings,
): void {
  const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
  response.cookie(AUTH_COOKIES.REFRESH, refreshToken, {
    ...baseOptions(settings),
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
    maxAge,
  });
  response.cookie(AUTH_COOKIES.CSRF, randomBytes(32).toString('base64url'), {
    ...baseOptions(settings),
    httpOnly: false,
    path: '/',
    maxAge,
  });
}

export function clearSessionCookies(response: Response, settings: CookieSettings): void {
  response.clearCookie(AUTH_COOKIES.REFRESH, {
    ...baseOptions(settings),
    httpOnly: true,
    path: REFRESH_COOKIE_PATH,
  });
  response.clearCookie(AUTH_COOKIES.CSRF, { ...baseOptions(settings), path: '/' });
}

export function readRefreshCookie(request: Request): string | null {
  const cookies = request.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[AUTH_COOKIES.REFRESH];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function csrfError(): AppException {
  return new AppException(
    'CSRF_TOKEN_INVALID',
    'Запрос отклонён защитой от CSRF',
    HttpStatus.FORBIDDEN,
  );
}

/** Origin (если браузер его прислал) обязан входить в whitelist. */
export function assertAllowedOrigin(request: Request, allowedOrigins: readonly string[]): void {
  const origin = request.headers.origin;
  if (origin !== undefined && !allowedOrigins.includes(origin)) {
    throw csrfError();
  }
}

/**
 * Защита cookie-аутентифицированных endpoints (refresh/logout):
 * SameSite=Strict + проверка Origin + double-submit токен (cookie == заголовок X-CSRF-Token).
 */
export function assertCsrf(request: Request, allowedOrigins: readonly string[]): void {
  assertAllowedOrigin(request, allowedOrigins);
  const cookies = request.cookies as Record<string, unknown> | undefined;
  const cookieValue = cookies?.[AUTH_COOKIES.CSRF];
  const headerValue = request.headers[CSRF_HEADER];
  if (typeof cookieValue !== 'string' || typeof headerValue !== 'string') throw csrfError();
  const a = Buffer.from(cookieValue);
  const b = Buffer.from(headerValue);
  if (a.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) throw csrfError();
}
