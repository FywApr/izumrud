import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/shared/api/errors';

/**
 * Ошибки 4xx не повторяются (повтор не изменит результат и может нагружать auth),
 * сетевые/5xx — максимум один повтор. 401 обрабатывается interceptor-ом (одно обновление сессии).
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}
