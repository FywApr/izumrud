import type { PermissionCode } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';

export interface ScopeOrganization {
  id: string;
  name: string;
}

const storageKey = (userId: string | undefined) => `izumrud.org-scope.${userId ?? 'anonymous'}`;

function readStored(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/**
 * Организации, доступные пользователю с указанным разрешением (из GET /organizations/accessible), и выбранная
 * организация. Выбор хранится в localStorage отдельно для каждого пользователя; если организация одна —
 * выбирается автоматически. `organizationId` пуст, пока список не загружен или организаций нет.
 */
export function useOrganizationScope(permission: PermissionCode) {
  const { user } = useAuth();
  const key = storageKey(user?.id);
  const accessible = useQuery({
    queryKey: ['accessible-organizations', permission],
    queryFn: () => organizationsApi.accessible(permission),
    staleTime: 60_000,
  });
  const organizations = useMemo<ScopeOrganization[]>(
    () => (accessible.data ?? []).map((o) => ({ id: o.id, name: o.name })),
    [accessible.data],
  );
  const [stored, setStored] = useState(() => readStored(key));
  const organizationId =
    organizations.length === 1
      ? organizations[0]!.id
      : (organizations.find((o) => o.id === stored)?.id ?? organizations[0]?.id ?? '');
  const setOrganizationId = useCallback(
    (id: string) => {
      setStored(id);
      try {
        window.localStorage.setItem(key, id);
      } catch {
        // хранилище недоступно — выбор действует только в рамках сессии страницы
      }
    },
    [key],
  );
  return {
    organizations,
    organizationId,
    /** Значение для параметра запроса: undefined, пока организация не определена. */
    organizationParam: organizationId || undefined,
    setOrganizationId,
    isLoading: accessible.isLoading,
    error: accessible.error,
    refetch: accessible.refetch,
  };
}

export type OrganizationScope = ReturnType<typeof useOrganizationScope>;
