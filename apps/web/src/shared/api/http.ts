import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { AUTH_COOKIES, CSRF_HEADER, type AccessTokenResponse } from '@izumrud/shared';
import { readCookie, tokenStore } from '../auth/token-store';
import { toApiError } from './errors';

export const API_BASE_URL = '/api/v1';

/** Endpoints, для которых не выполняется автоматическое обновление сессии при 401. */
const AUTH_ENDPOINTS = ['/auth/login', '/auth/refresh', '/auth/logout'];

export const http = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 20_000,
  headers: { Accept: 'application/json' },
});

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

let sessionExpiredHandler: (() => void) | null = null;
export function onSessionExpired(handler: () => void): () => void {
  sessionExpiredHandler = handler;
  return () => {
    if (sessionExpiredHandler === handler) sessionExpiredHandler = null;
  };
}

let passwordChangeRequiredHandler: (() => void) | null = null;
/** Любой ответ 403 PASSWORD_CHANGE_REQUIRED: пароль временный, нужно перейти к его смене. */
export function onPasswordChangeRequired(handler: () => void): () => void {
  passwordChangeRequiredHandler = handler;
  return () => {
    if (passwordChangeRequiredHandler === handler) passwordChangeRequiredHandler = null;
  };
}

function csrfHeaders(): Record<string, string> {
  const csrf = readCookie(AUTH_COOKIES.CSRF);
  return csrf ? { [CSRF_HEADER]: csrf } : {};
}

export function hasSessionCookie(): boolean {
  return readCookie(AUTH_COOKIES.CSRF) !== null;
}

let refreshInFlight: Promise<string> | null = null;

async function performRefresh(): Promise<string> {
  const response = await http.post<AccessTokenResponse>('/auth/refresh', undefined, {
    headers: csrfHeaders(),
  });
  tokenStore.set(response.data.accessToken);
  return response.data.accessToken;
}

/**
 * Обновление access token: одно на вкладку (single-flight) и последовательно между
 * вкладками (Web Locks API), чтобы параллельные вкладки не предъявляли один refresh token.
 */
export function refreshAccessToken(): Promise<string> {
  if (!refreshInFlight) {
    const run = () => performRefresh();
    const locked =
      typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks
        ? navigator.locks.request('izumrud-auth-refresh', run)
        : run();
    refreshInFlight = locked.finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

http.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token && !config.headers.has('Authorization')) {
    config.headers.set('Authorization', `Bearer ${token}`);
  }
  return config;
});

http.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as RetriableConfig | undefined;
    const isAuthEndpoint = AUTH_ENDPOINTS.some((path) => config?.url?.startsWith(path));

    // Один повтор после обновления сессии; для auth-endpoints повторов нет (нет бесконечных циклов).
    if (error.response?.status === 401 && config && !config._retried && !isAuthEndpoint) {
      config._retried = true;
      try {
        const token = await refreshAccessToken();
        config.headers.set('Authorization', `Bearer ${token}`);
        return await http.request(config);
      } catch (refreshError) {
        tokenStore.clear();
        sessionExpiredHandler?.();
        return Promise.reject(toApiError(refreshError));
      }
    }
    const apiError = toApiError(error);
    if (apiError.status === 403 && apiError.code === 'PASSWORD_CHANGE_REQUIRED') {
      passwordChangeRequiredHandler?.();
    }
    return Promise.reject(apiError);
  },
);

export { csrfHeaders };
