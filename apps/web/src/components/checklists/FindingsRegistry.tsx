import {
  FINDING_SEVERITIES,
  FINDING_SEVERITY_LABELS,
  FINDING_STATUSES,
  PERMISSIONS,
  type FindingSeverity,
  type FindingStatus,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { checklistsApi, type FindingRow } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { checklistKeys, FINDING_STATUS_TONE, SEVERITY_TONE } from './checklist-utils';
import { FindingStatusDialog } from './FindingStatusDialog';
import { ALL_VALUE, type ListFilters } from './list-filters';

/**
 * Реестр нарушений аудитов: фильтры по серьёзности и статусу. Статус исправления меняется только с audits.manage
 * (сервер проверяет право независимо от кнопки). Каждое нарушение связано с задачей на исправление.
 */
export function FindingsRegistry({
  filters,
  organizationId,
}: {
  filters: ListFilters;
  organizationId?: string;
}) {
  const m = useMessages().cl;
  const t = m.findings;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.AUDITS_MANAGE);
  const [changing, setChanging] = useState<FindingRow | null>(null);
  const severity = filters.get('severity');
  const status = filters.get('fstatus');
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [
      ...checklistKeys.findings,
      { severity, status, page, pageSize, organizationId: organizationId ?? null },
    ],
    queryFn: () =>
      checklistsApi.listFindings({
        ...(severity ? { severity: severity as FindingSeverity } : {}),
        ...(status ? { status: status as FindingStatus } : {}),
        ...(organizationId ? { organizationId } : {}),
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<FindingRow>[]>(
    () => [
      {
        id: 'severity',
        header: t.columns.severity,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.severityLabel}
            tone={SEVERITY_TONE[row.original.severity]}
          />
        ),
      },
      {
        id: 'description',
        header: t.columns.description,
        cell: ({ row }) => (
          <Link
            to={`/checklists/audits/${row.original.auditId}`}
            className="break-words hover:text-primary hover:underline"
          >
            {row.original.description}
          </Link>
        ),
      },
      {
        id: 'place',
        header: t.columns.place,
        cell: ({ row }) => (
          <span>
            {row.original.organizationName} · {row.original.branchName}
          </span>
        ),
      },
      {
        id: 'date',
        header: t.columns.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDate(row.original.auditDate)}</span>
        ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={t.status[row.original.status]}
            tone={FINDING_STATUS_TONE[row.original.status]}
          />
        ),
      },
      {
        id: 'task',
        header: t.columns.task,
        cell: ({ row }) =>
          row.original.task ? (
            <Link
              to={`/tasks/${row.original.task.id}`}
              className="font-medium text-primary hover:underline"
            >
              {row.original.task.number}
            </Link>
          ) : (
            '—'
          ),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">{t.columns.actions}</span>,
              cell: ({ row }: { row: { original: FindingRow } }) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setChanging(row.original)}
                  aria-label={`${t.changeStatus}: ${row.original.description}`}
                >
                  {t.changeStatus}
                </Button>
              ),
            } satisfies DataTableColumn<FindingRow>,
          ]
        : []),
    ],
    [t, canManage],
  );

  return (
    <div className="space-y-4">
      <section className="surface p-4" aria-label={t.filters}>
        <FilterBar
          hasActiveFilters={Boolean(severity || status)}
          onReset={() => filters.set({ severity: undefined, fstatus: undefined })}
        >
          <FilterSelect
            label={t.columns.severity}
            value={severity || ALL_VALUE}
            onChange={(v) => filters.set({ severity: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...FINDING_SEVERITIES.map((s) => ({ value: s, label: FINDING_SEVERITY_LABELS[s] })),
            ]}
          />
          <FilterSelect
            label={t.columns.status}
            value={status || ALL_VALUE}
            onChange={(v) => filters.set({ fstatus: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...FINDING_STATUSES.map((s) => ({ value: s, label: t.status[s] })),
            ]}
          />
        </FilterBar>
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={m.tabs.findings}
        columnClassName={{ place: 'hidden md:table-cell', date: 'hidden lg:table-cell' }}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => filters.set({ page: String(p) })}
              onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: undefined })}
              entityLabel={t.entity}
            />
          ) : null
        }
      />
      {changing ? (
        <FindingStatusDialog finding={changing} onOpenChange={(o) => !o && setChanging(null)} />
      ) : null}
    </div>
  );
}
