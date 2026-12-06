import type { PermissionCode } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { accessBranchesApi } from '@/shared/api/children-api';

/** Организации (и их филиалы), в которых у пользователя есть разрешение; выбор — локальное состояние. */
export function useOrgScope(permission: PermissionCode) {
  const branches = useQuery({
    queryKey: ['access-branches', permission],
    queryFn: () => accessBranchesApi.list(permission),
  });
  const organizations = useMemo(() => {
    const map = new Map<string, { id: string; name: string; branchIds: string[] }>();
    for (const b of branches.data ?? []) {
      const entry = map.get(b.organization.id) ?? {
        id: b.organization.id,
        name: b.organization.name,
        branchIds: [],
      };
      entry.branchIds.push(b.id);
      map.set(b.organization.id, entry);
    }
    return [...map.values()];
  }, [branches.data]);
  const [selected, setSelected] = useState('');
  const organizationId =
    organizations.find((o) => o.id === selected)?.id ?? organizations[0]?.id ?? '';
  return {
    branches,
    organizations,
    organizationId,
    organization: organizations.find((o) => o.id === organizationId) ?? null,
    setOrganizationId: setSelected,
  };
}
