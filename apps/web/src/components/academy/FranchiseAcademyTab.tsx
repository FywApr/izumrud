import { useQuery } from '@tanstack/react-query';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import type { AcademySummaryRow } from '@izumrud/shared';
import { useMemo } from 'react';
import { academyKeys } from './academy-utils';

/** Вкладка «Академия» карточки франчайзи: сводка выполнения обучения организации (только факты). */
export function FranchiseAcademyTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().acad.franchise;
  const query = useQuery({
    queryKey: academyKeys.summary(organizationId),
    queryFn: () => academyApi.summary({ organizationId }),
  });
  const columns = useMemo<DataTableColumn<AcademySummaryRow>[]>(
    () => [
      {
        id: 'branch',
        header: t.columns.branch,
        cell: ({ row }) => row.original.branchName ?? t.organizationLevel,
      },
      {
        id: 'assignments',
        header: t.columns.assignments,
        cell: ({ row }) => <span className="tabular-nums">{row.original.assignments}</span>,
      },
      {
        id: 'notStarted',
        header: t.columns.notStarted,
        cell: ({ row }) => <span className="tabular-nums">{row.original.notStarted}</span>,
      },
      {
        id: 'inProgress',
        header: t.columns.inProgress,
        cell: ({ row }) => <span className="tabular-nums">{row.original.inProgress}</span>,
      },
      {
        id: 'completed',
        header: t.columns.completed,
        cell: ({ row }) => <span className="tabular-nums">{row.original.completed}</span>,
      },
      {
        id: 'overdue',
        header: t.columns.overdue,
        cell: ({ row }) => <span className="tabular-nums">{row.original.overdue}</span>,
      },
    ],
    [t],
  );
  if (query.isLoading) return <LoadingSkeleton variant="table" />;
  if (query.isError || !query.data)
    return (
      <ErrorState title={t.loadError} error={query.error} onRetry={() => void query.refetch()} />
    );
  const s = query.data;
  return (
    <section className="space-y-3" aria-labelledby="fr-academy">
      <h2 id="fr-academy" className="text-base font-semibold">
        {t.title}
      </h2>
      <p className="text-sm text-muted-foreground">{t.note}</p>
      {s.totals.assignments === 0 && s.rows.length === 0 ? (
        <EmptyState title={t.empty} description={t.emptyHint} />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label={t.totals}>
            {(
              [
                ['assignments', s.totals.assignments],
                ['notStarted', s.totals.notStarted],
                ['inProgress', s.totals.inProgress],
                ['completed', s.totals.completed],
                ['overdue', s.totals.overdue],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="surface p-3">
                <dt className="text-xs text-muted-foreground">{t.columns[k]}</dt>
                <dd className="text-xl font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <DataTable
            columns={columns}
            data={s.rows}
            getRowId={(r) => `${r.organizationId}-${r.branchId ?? 'org'}`}
            caption={t.title}
            emptyTitle={t.empty}
          />
        </>
      )}
      <p className="text-xs text-muted-foreground">
        {t.generated}: {formatDateTime(s.generatedAt)}
      </p>
    </section>
  );
}
