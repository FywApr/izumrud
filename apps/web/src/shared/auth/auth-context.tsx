import { useQueryClient } from '@tanstack/react-query';
import type { CurrentUser, LoginRequest, PermissionCode } from '@izumrud/shared';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { authApi } from '../api/endpoints';
import {
  hasSessionCookie,
  onPasswordChangeRequired,
  onSessionExpired,
  refreshAccessToken,
} from '../api/http';
import { tokenStore } from './token-store';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: CurrentUser | null;
  /** Причина перехода в anonymous (для сообщения на экране входа). */
  sessionExpired: boolean;
  /** Пользователь вышел сам: экран входа открывается без returnTo. */
  signedOut: boolean;
  login: (credentials: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** Только для отображения UI. Сервер проверяет права независимо. */
  can: (permission: PermissionCode) => boolean;
  /** Разрешение, действующее в области «Сеть» (вкладки/действия головного офиса). Только для UI; сервер проверяет сам. */
  canNetwork: (permission: PermissionCode) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  // Без cookie сессии восстанавливать нечего — сразу anonymous, без лишнего запроса.
  const [status, setStatus] = useState<AuthStatus>(() =>
    hasSessionCookie() ? 'loading' : 'anonymous',
  );
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const bootstrapped = useRef(false);

  const resetToAnonymous = useCallback(
    (expired: boolean, explicit = false) => {
      tokenStore.clear();
      setSignedOut(explicit);
      setUser(null);
      setStatus('anonymous');
      setSessionExpired(expired);
      queryClient.clear();
    },
    [queryClient],
  );

  // Восстановление сеанса после перезагрузки страницы по HttpOnly refresh cookie.
  useEffect(() => {
    if (bootstrapped.current || status !== 'loading') return;
    bootstrapped.current = true;
    void (async () => {
      try {
        await refreshAccessToken();
        setUser(await authApi.me());
        setStatus('authenticated');
      } catch {
        resetToAnonymous(false);
      }
    })();
  }, [resetToAnonymous, status]);

  useEffect(() => onSessionExpired(() => resetToAnonymous(true)), [resetToAnonymous]);

  // Сервер ответил 403 PASSWORD_CHANGE_REQUIRED: помечаем профиль, guard перенаправит на смену пароля.
  useEffect(
    () =>
      onPasswordChangeRequired(() =>
        setUser((u) =>
          u && !u.passwordChangeRequired ? { ...u, passwordChangeRequired: true } : u,
        ),
      ),
    [],
  );

  const login = useCallback(async (credentials: LoginRequest) => {
    const tokens = await authApi.login(credentials);
    tokenStore.set(tokens.accessToken);
    setUser(await authApi.me());
    setSessionExpired(false);
    setSignedOut(false);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      resetToAnonymous(false, true);
    }
  }, [resetToAnonymous]);

  const logoutAll = useCallback(async () => {
    try {
      await authApi.logoutAll();
    } finally {
      resetToAnonymous(false, true);
    }
  }, [resetToAnonymous]);

  const refreshProfile = useCallback(async () => {
    setUser(await authApi.me());
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      sessionExpired,
      signedOut,
      login,
      logout,
      logoutAll,
      refreshProfile,
      can: (permission) => user?.permissions.includes(permission) ?? false,
      canNetwork: (permission) => user?.networkPermissions?.includes(permission) ?? false,
    }),
    [status, user, sessionExpired, signedOut, login, logout, logoutAll, refreshProfile],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const context = use(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}

export { AuthContext };
