import type { HistoryEntry, Paginated } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

/** Читаемые изменения полей: подписи и значения подготовлены сервером (без технических токенов). */
function FieldLines({ fields }: { fields: HistoryEntry['fields'] }) {
  if (!fields || fields.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      {fields.map((f) => (
        <li key={f.field}>
          {f.label}:{' '}
          {f.from !== null ? (
            <>
              <span className="line-through">{f.from}</span> → {f.to ?? '—'}
            </>
          ) : (
            (f.to ?? '—')
          )}
        </li>
      ))}
    </ul>
  );
}

/** История изменений из журнала аудита (реальные события, ТЗ 2.1.5). */
export function HistoryList({
  queryKey,
  load,
}: {
  queryKey: unknown[];
  load: (page: number) => Promise<Paginated<HistoryEntry>>;
}) {
  const m = useMessages();
  const [page, setPage] = useState(1);
  const query = useQuery<Paginated<HistoryEntry>, ApiError>({
    queryKey: [...queryKey, page],
    queryFn: () => load(page),
  });

  if (query.isLoading) return <LoadingSkeleton variant="table" rows={4} />;
  if (query.error) {
    return query.error.status === 403 ? (
      <ErrorState
        variant="forbidden"
        title={m.common.forbiddenTitle}
        description={m.cp.detail.history.noAccess}
      />
    ) : (
      <ErrorState requestId={query.error.requestId} onRetry={() => void query.refetch()} />
    );
  }
  const data = query.data;
  if (!data || data.items.length === 0)
    return <EmptyState icon={History} title={m.cp.detail.history.empty} />;

  return (
    <div className="space-y-4">
      <ol className="space-y-0 rounded-xl border bg-card">
        {data.items.map((entry) => (
          <li
            key={entry.id}
            className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0 sm:flex-row sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {entry.title || (m.cp.historyActions[entry.action] ?? entry.action)}
              </p>
              <FieldLines fields={entry.fields} />
            </div>
            <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
              <p className="tabular-nums">{formatDateTime(entry.createdAt)}</p>
              <p>{entry.actor?.fullName ?? m.cp.detail.history.system}</p>
            </div>
          </li>
        ))}
      </ol>
      {data.meta.totalPages > 1 ? (
        <Pagination
          page={page}
          pageSize={data.meta.pageSize}
          total={data.meta.total}
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}
