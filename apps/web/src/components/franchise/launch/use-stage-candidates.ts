import { useQuery } from '@tanstack/react-query';
import { franchiseApi } from '@/shared/api/franchise-api';
import { launchKeys } from './launch-utils';

/** Кандидаты на ответственного/исполнителя (сотрудники с доступом в организации). */
export function useStageCandidates(organizationId: string, enabled: boolean) {
  return useQuery({
    queryKey: launchKeys.candidates(organizationId),
    queryFn: () => franchiseApi.responsibleCandidates(organizationId),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}
