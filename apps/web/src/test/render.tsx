import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CurrentUser } from '@izumrud/shared';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { routes } from '@/app/routes';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthContext, type AuthContextValue } from '@/shared/auth/auth-context';

/** Тестовый пользователь без реальных персональных данных. */
export const testUser: CurrentUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.test',
  fullName: 'Тестовый Пользователь',
  status: 'ACTIVE',
  lastLoginAt: null,
  permissions: [],
  assignments: [],
  passwordChangeRequired: false,
};

export function renderWithAuth(path: string, auth: Partial<AuthContextValue>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const value: AuthContextValue = {
    status: 'anonymous',
    user: null,
    sessionExpired: false,
    signedOut: false,
    login: async () => undefined,
    logout: async () => undefined,
    logoutAll: async () => undefined,
    refreshProfile: async () => undefined,
    can: (permission) => auth.user?.permissions.includes(permission) ?? false,
    // В тестах без явного networkPermissions область «Сеть» приравнена к permissions (задайте networkPermissions: [] для франчайзи).
    canNetwork: (permission) =>
      (auth.user?.networkPermissions ?? auth.user?.permissions)?.includes(permission) ?? false,
    ...auth,
  };
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <AuthContext value={value}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </AuthContext>
    </QueryClientProvider>,
  );
  return { ...utils, router, queryClient };
}
