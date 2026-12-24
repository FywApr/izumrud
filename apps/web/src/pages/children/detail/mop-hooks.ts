import { PERMISSIONS, type ChildDetail, type ChildTrialItem } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { trialsApi } from '@/shared/api/schedule-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';

/** Адрес формы абонемента: ребёнок и филиал подставляются, пробное — необязательная подсказка. */
export function enrollmentHref(
  child: Pick<ChildDetail, 'id' | 'branches'>,
  trialBookingId?: string,
): string {
  const q = new URLSearchParams({ childId: child.id });
  if (trialBookingId) q.set('trialId', trialBookingId);
  return `/enrollments/new?${q.toString()}`;
}

export function useChildMopAbilities(child: ChildDetail) {
  const { can } = useAuth();
  const active = child.status !== 'ARCHIVED';
  return {
    canBookTrial: active && can(PERMISSIONS.TRIALS_MANAGE),
    canEnroll: active && can(PERMISSIONS.SERVICES_ENROLL),
    canReadTrials: can(PERMISSIONS.TRIALS_READ),
  };
}

export function useChildTrials(childId: string, enabled: boolean) {
  return useQuery<ChildTrialItem[], ApiError>({
    queryKey: ['children', childId, 'trials'],
    queryFn: () => trialsApi.forChild(childId),
    enabled,
  });
}
