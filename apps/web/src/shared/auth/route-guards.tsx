import type { PermissionCode } from '@izumrud/shared';
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { useMessages } from '../i18n';
import { useAuth } from './auth-context';

export const PASSWORD_PAGE_PATH = '/account/password';

/** Безопасный returnTo: только относительный путь внутри приложения. */
export function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return '/';
  return value;
}

function FullScreenLoader() {
  const m = useMessages();
  return (
    <div
      className="flex min-h-dvh items-center justify-center p-6"
      role="status"
      aria-live="polite"
    >
      <div className="w-full max-w-sm space-y-3">
        <p className="text-center text-sm text-muted-foreground">{m.auth.checkingSession}</p>
        <LoadingSkeleton variant="card" />
      </div>
    </div>
  );
}

/** Защищённые маршруты: неаутентифицированный пользователь уходит на /login. */
export function RequireAuth() {
  const { status, signedOut, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  // Временный пароль: до смены доступна только страница смены пароля.
  if (
    status === 'authenticated' &&
    user?.passwordChangeRequired &&
    location.pathname !== PASSWORD_PAGE_PATH
  ) {
    return <Navigate to={PASSWORD_PAGE_PATH} replace />;
  }
  if (status === 'anonymous') {
    if (signedOut) return <Navigate to="/login" replace />;
    const returnTo = `${location.pathname}${location.search}`;
    const query = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
    return <Navigate to={`/login${query}`} replace />;
  }
  return <Outlet />;
}

/** Страница входа недоступна уже вошедшему пользователю. */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader />;
  if (status === 'authenticated') {
    return (
      <Navigate to={safeReturnTo(new URLSearchParams(location.search).get('returnTo'))} replace />
    );
  }
  return children;
}

/**
 * Скрывает раздел без нужного разрешения. Это удобство интерфейса —
 * API проверяет разрешение и область данных самостоятельно.
 */
export function RequirePermission({
  permission,
  anyOf,
  children,
}: {
  permission?: PermissionCode;
  /** Достаточно любого из разрешений (например, полное право или право «*.own» тренера). */
  anyOf?: readonly PermissionCode[];
  children: ReactNode;
}) {
  const { can } = useAuth();
  const m = useMessages();
  const allowed = anyOf ? anyOf.some((p) => can(p)) : permission ? can(permission) : true;
  if (!allowed) {
    return (
      <ErrorState
        variant="forbidden"
        title={m.common.forbiddenTitle}
        description={m.common.forbiddenText}
      />
    );
  }
  return children;
}
