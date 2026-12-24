import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { accountingSummaryApi } from '@/shared/api/home-api';
import { useAuth } from '@/shared/auth/auth-context';

/**
 * У1: переключатель «Мои группы / Все» имеет смысл только сотруднику учёта (подача перерасчётов
 * или обработка задач). Область данных всё равно ограничивает сервер: `mine` лишь сужает выборку.
 */
export function useAccountingScope() {
  const { can } = useAuth();
  const eligible = can(PERMISSIONS.FINANCE_RECALC_REQUEST) || can(PERMISSIONS.TASKS_PROCESS);
  const summary = useQuery({
    queryKey: ['tasks', 'accounting-summary'],
    queryFn: accountingSummaryApi.summary,
    enabled: eligible,
    staleTime: 60_000,
  });
  return {
    eligible,
    summary,
    /** `undefined`, пока сводка не загрузилась или недоступна. */
    hasAssignments: summary.data?.hasAssignments,
  };
}
