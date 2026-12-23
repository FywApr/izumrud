import { useQuery } from '@tanstack/react-query';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { reportKeys } from './report-utils';

/** Состояние ограниченного режима организации (ТЗ 2.5.18); ошибка не повторяется — баннер просто не показывается. */
export function useRestriction(organizationId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: reportKeys.restriction(organizationId ?? ''),
    queryFn: () => franchiseReportsApi.restriction(organizationId!),
    enabled: Boolean(organizationId) && enabled,
    retry: false,
  });
}
