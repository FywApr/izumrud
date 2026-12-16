import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { accessBranchesApi } from '@/shared/api/children-api';
import { employeesApi } from '@/shared/api/employees-api';

/** Филиалы, в которых у пользователя есть указанное право (область проверяет сервер). */
export function useBranchOptions(permission: PermissionCode = PERMISSIONS.EMPLOYEES_READ) {
  return useQuery({
    queryKey: ['access-branches', permission],
    queryFn: () => accessBranchesApi.list(permission),
    staleTime: 60_000,
  });
}

export function useDepartmentOptions(status?: 'ACTIVE' | 'ARCHIVED') {
  return useQuery({
    queryKey: ['employees', 'departments', status ?? 'all'],
    queryFn: () => employeesApi.departments(status),
    staleTime: 30_000,
  });
}

export function usePositionOptions(status?: 'ACTIVE' | 'ARCHIVED') {
  return useQuery({
    queryKey: ['employees', 'positions', status ?? 'all'],
    queryFn: () => employeesApi.positions(status),
    staleTime: 30_000,
  });
}

/** Поиск руководителя среди действующих сотрудников для EntityPicker. */
export async function searchManagers(query: string) {
  const page = await employeesApi.list({
    search: query,
    status: 'ACTIVE',
    pageSize: 10,
    sort: 'name',
  });
  return page.items.map((e) => ({
    id: e.id,
    label: e.fullName,
    description: [e.position?.name, e.branch?.name].filter(Boolean).join(' · ') || undefined,
  }));
}
