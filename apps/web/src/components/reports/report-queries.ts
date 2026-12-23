import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { FilterOption } from '@/components/common/FilterSelect';
import { useBranchOptions } from '@/pages/employees/employee-queries';
import { reportsApi } from '@/shared/api/reports-api';

export function useReportCatalog() {
  return useQuery({
    queryKey: ['reports', 'catalog'],
    queryFn: () => reportsApi.catalog(),
    staleTime: 5 * 60_000,
  });
}

/** Филиалы выбранной организации, доступные пользователю в разделе отчётов. */
export function useReportBranches(organizationId: string): FilterOption[] {
  const branches = useBranchOptions(PERMISSIONS.ANALYTICS_REPORTS_READ);
  return useMemo(
    () =>
      (branches.data ?? [])
        .filter((b) => !organizationId || b.organization.id === organizationId)
        .map((b) => ({ value: b.id, label: b.name })),
    [branches.data, organizationId],
  );
}
