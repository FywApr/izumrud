import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { useMemo } from 'react';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { useAnalyticsFilters } from '@/pages/analytics/analytics-utils';
import { useBranchOptions } from '@/pages/employees/employee-queries';

/**
 * Область и период аналитики: организация (хранится на пользователя), филиал и период — в URL.
 * Филиалы ограничены выбранной организацией; чужой филиал из URL отбрасывается.
 */
export function useDashboardScope(permission: PermissionCode = PERMISSIONS.ANALYTICS_KPI_READ) {
  const scope = useOrganizationScope(permission);
  const filters = useAnalyticsFilters();
  const branchesQuery = useBranchOptions(permission);
  const branches = useMemo(
    () => (branchesQuery.data ?? []).filter((b) => b.organization.id === scope.organizationId),
    [branchesQuery.data, scope.organizationId],
  );
  const branchNames = useMemo(
    () => new Map((branchesQuery.data ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );
  const branchId =
    filters.branchId && branches.some((b) => b.id === filters.branchId)
      ? filters.branchId
      : undefined;
  const ready =
    !scope.isLoading && !scope.error && scope.organizationId !== '' && !filters.periodInvalid;
  return { scope, filters, branches, branchNames, branchId, ready };
}

export type DashboardScope = ReturnType<typeof useDashboardScope>;
