import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';

/** Загрузка → скелетон, ошибка (в т. ч. 403) → ErrorState с повтором, данные → содержимое. */
export function QueryBoundary<T>({
  query,
  skeleton = 'table',
  children,
}: {
  query: UseQueryResult<T>;
  skeleton?: 'table' | 'card';
  children: (data: T) => ReactNode;
}) {
  if (query.isLoading) return <LoadingSkeleton variant={skeleton} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return null;
  return <>{children(query.data)}</>;
}
