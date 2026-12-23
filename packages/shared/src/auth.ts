import type { AccessAssignmentView } from './access.js';
import type { PermissionCode } from './permissions.js';

/** Имена cookie/заголовков сессии. Значения токенов клиент никогда не сохраняет в localStorage. */
export const AUTH_COOKIES = {
  REFRESH: 'izumrud_rt',
  CSRF: 'izumrud_csrf',
} as const;

export const CSRF_HEADER = 'x-csrf-token';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AccessTokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  /** Время жизни access token в секундах. */
  expiresIn: number;
}

export type UserStatus = 'ACTIVE' | 'BLOCKED';

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string;
  status: UserStatus;
  lastLoginAt: string | null;
  permissions: PermissionCode[];
  /** Разрешения, действующие в области «Сеть» (для скрытия вкладок головного офиса; сервер проверяет область сам). API всегда возвращает поле. */
  networkPermissions?: PermissionCode[];
  assignments: AccessAssignmentView[];
  /** true — пароль временный: доступны только `GET /auth/me`, `POST /auth/change-password`, выход. */
  passwordChangeRequired: boolean;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}
