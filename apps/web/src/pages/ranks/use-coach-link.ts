import { useQuery } from '@tanstack/react-query';
import type { RankChildSearchScope } from '@izumrud/shared';
import { toApiError } from '@/shared/api/errors';
import { ranksApi } from '@/shared/api/ranks-api';
import { childSearchQueryKey } from './rank-logic';

export const SEARCH_LIMIT = 50;

/** Запрос поиска детей для заявки (общий для выбора детей и проверки связи с тренером). */
export function childSearchOptions(scope: RankChildSearchScope, q: string) {
  return {
    queryKey: childSearchQueryKey(scope, q),
    queryFn: () => ranksApi.searchChildren({ scope, q: q || undefined, limit: SEARCH_LIMIT }),
    retry: (count: number, error: unknown) => toApiError(error).status >= 500 && count < 2,
  };
}

/**
 * Связана ли учётная запись с тренером. Отдельного признака в профиле нет, поэтому используется тот же
 * запрос поиска «своих» детей, что и в форме (кэш общий): 403 означает, что заявку создать нельзя.
 */
export function useCoachLink(enabled = true) {
  const q = useQuery({ ...childSearchOptions('own', ''), enabled, staleTime: 5 * 60_000 });
  const error = q.isError ? toApiError(q.error) : null;
  return {
    checking: q.isPending && enabled,
    blocked: error !== null && error.status === 403,
    message: error?.status === 403 ? error.message : null,
  };
}
