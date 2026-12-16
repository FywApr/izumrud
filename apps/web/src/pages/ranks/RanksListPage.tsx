import {
  PERMISSIONS,
  RANK_APPLICATION_STATUSES,
  RANK_APPLICATION_STATUS_LABELS,
} from '@izumrud/shared';
import type { RankApplicationStatus, RankApplicationView } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { accessBranchesApi } from '@/shared/api/children-api';
import { ranksApi } from '@/shared/api/ranks-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { RankStatusBadge } from './rank-ui';
import { useCoachLink } from './use-coach-link';

const ALL = '__all__';
const PAGE_SIZES = [20, 50, 100];

/** Список заявок на разряды (ТЗ 2.3.6). Фильтры — в URL; область данных проверяет сервер. */
export function RanksListPage() {
  const m = useMessages().ranks;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? undefined;
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const pageSize = PAGE_SIZES.includes(Number(params.get('size')))
    ? Number(params.get('size'))
    : PAGE_SIZES[0]!;
  const statusParam = get('status');
  const status = (RANK_APPLICATION_STATUSES as readonly string[]).includes(statusParam ?? '')
    ? (statusParam as RankApplicationStatus)
    : undefined;
  const query = {
    status,
    branchId: get('branchId'),
    mine: get('mine') === 'true' ? true : undefined,
  };
  const list = useQuery({
    queryKey: ['ranks', 'list', query, page, pageSize],
    queryFn: () => ranksApi.list({ ...query, page, pageSize }),
    placeholderData: keepPreviousData,
  });
  const canCreate = can(PERMISSIONS.RANKS_APPLICATIONS_CREATE);
  const coachLink = useCoachLink(canCreate);
  const branches = useQuery({
    queryKey: ['access-branches', 'ranks'],
    queryFn: async () => {
      const perms = [
        PERMISSIONS.RANKS_APPLICATIONS_CREATE,
        PERMISSIONS.RANKS_APPLICATIONS_READ,
        PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
      ].filter((p) => can(p));
      const all = await Promise.all(perms.map((p) => accessBranchesApi.list(p)));
      return [...new Map(all.flat().map((b) => [b.id, b])).values()];
    },
  });
  // Фильтр «только мои» осмыслен тренеру, который может и создавать заявки, и видеть чужие.
  const showMine =
    canCreate &&
    (can(PERMISSIONS.RANKS_APPLICATIONS_READ) || can(PERMISSIONS.RANKS_APPLICATIONS_PROCESS));

  const columns = useMemo<DataTableColumn<RankApplicationView>[]>(
    () => [
      {
        id: 'created',
        header: m.columns.created,
        cell: ({ row }) => (
          <Link
            to={`/ranks/${row.original.id}`}
            className="whitespace-nowrap text-primary underline-offset-2 hover:underline"
            aria-label={`${m.open}: ${formatDateTime(row.original.createdAt)}`}
          >
            {formatDateTime(row.original.createdAt)}
          </Link>
        ),
      },
      {
        id: 'branch',
        header: m.columns.branch,
        cell: ({ row }) => <span className="min-w-28 break-words">{row.original.branchName}</span>,
      },
      {
        id: 'coach',
        header: m.columns.coach,
        cell: ({ row }) => (
          <span className="min-w-28 break-words">{row.original.coach.fullName}</span>
        ),
      },
      {
        id: 'children',
        header: m.columns.children,
        cell: ({ row }) => <span className="tabular-nums">{row.original.itemCount}</span>,
      },
      {
        id: 'decided',
        header: m.columns.decided,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.decidedCount}/{row.original.itemCount}
          </span>
        ),
      },
      {
        id: 'status',
        header: m.columns.status,
        cell: ({ row }) => <RankStatusBadge status={row.original.status} />,
      },
      {
        id: 'updated',
        header: m.columns.updated,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.updatedAt)}</span>
        ),
      },
    ],
    [m],
  );

  const hasFilters = Object.values(query).some((v) => v !== undefined);
  return (
    <div className="space-y-5">
      <PageHeader
        title={m.title}
        description={m.subtitle}
        actions={
          canCreate && !coachLink.blocked ? (
            <Button asChild>
              <Link to="/ranks/new">
                <Plus aria-hidden />
                {m.create}
              </Link>
            </Button>
          ) : canCreate ? (
            <Button disabled aria-describedby="rank-create-unavailable">
              <Plus aria-hidden />
              {m.create}
            </Button>
          ) : undefined
        }
      />
      {canCreate && coachLink.blocked ? (
        <p
          id="rank-create-unavailable"
          role="note"
          className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground"
          data-testid="rank-create-unavailable"
        >
          <span className="font-medium text-foreground">{m.form.createUnavailable}: </span>
          {coachLink.message ? `${coachLink.message}. ` : ''}
          {m.form.notLinkedHint}
        </p>
      ) : null}
      <FilterBar
        hasActiveFilters={hasFilters}
        onReset={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <FilterSelect
          label={m.filters.status}
          value={query.status ?? ALL}
          onChange={(v) => set({ status: v })}
          options={[
            { value: ALL, label: m.filters.allStatuses },
            ...RANK_APPLICATION_STATUSES.map((s) => ({
              value: s,
              label: RANK_APPLICATION_STATUS_LABELS[s],
            })),
          ]}
        />
        <FilterSelect
          label={m.filters.branch}
          value={query.branchId ?? ALL}
          onChange={(v) => set({ branchId: v })}
          options={[
            { value: ALL, label: m.filters.allBranches },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        {showMine ? (
          <label className="flex h-12 items-center gap-2 rounded-xl border bg-card px-3 text-sm">
            <Checkbox
              checked={query.mine === true}
              onCheckedChange={(c) => set({ mine: c === true ? 'true' : undefined })}
            />
            {m.filters.mine}
          </label>
        ) : null}
      </FilterBar>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isPending}
        error={list.isError ? (list.error as Error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={m.empty}
        emptyDescription={m.emptyText}
        caption={m.title}
      />
      {list.data && list.data.meta.total > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={list.data.meta.total}
          entityLabel={m.entity}
          pageSizeOptions={PAGE_SIZES}
          onPageChange={(p) => set({ page: String(p) })}
          onPageSizeChange={(n) => set({ size: String(n) })}
        />
      ) : null}
    </div>
  );
}
