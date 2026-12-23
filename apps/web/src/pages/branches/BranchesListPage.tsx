import { DateField } from '@/components/common/DateField';
import {
  BRANCH_STATUS_LABELS,
  BRANCH_STATUSES,
  BRANCH_TYPE_LABELS,
  BRANCH_TYPES,
  type BranchListItem,
  type BranchSortField,
  type BranchStatus,
  type BranchType,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, Eye, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { LoadValue } from '@/components/branches/LoadValue';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { branchesApi } from '@/shared/api/branches-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { BranchFormDialog } from './BranchFormDialog';

const ALL = '__all__';

function SortHeader({
  label,
  field,
  sort,
  order,
  onSort,
}: {
  label: string;
  field: BranchSortField;
  sort: BranchSortField;
  order: 'asc' | 'desc';
  onSort: (f: BranchSortField) => void;
}) {
  const active = sort === field;
  const Icon = !active ? ArrowUpDown : order === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      className="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`${label}: сортировка`}
    >
      {label}
      <Icon className={active ? 'size-3.5 text-primary' : 'size-3.5 opacity-50'} aria-hidden />
    </button>
  );
}

/**
 * Реестр филиалов (ТЗ 2.1.14): фильтры (период, город, статус, администратор, тип), поиск,
 * серверные сортировка и пагинация. Счётчики — из связей БД; финансы и посещаемость — только из
 * подключённых модулей (иначе «Нет данных»).
 */
export function BranchesListPage() {
  const m = useMessages().br;
  const l = m.list;
  const [params, setParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const get = (k: string) => params.get(k) ?? undefined;
  const query = {
    search: get('search'),
    city: get('city'),
    status: get('status') as BranchStatus | undefined,
    type: get('type') as BranchType | undefined,
    administratorId: get('administratorId'),
    from: get('from'),
    to: get('to'),
    sort: (get('sort') as BranchSortField | undefined) ?? 'name',
    order: (get('order') as 'asc' | 'desc' | undefined) ?? 'asc',
    page: Number(get('page') ?? 1),
    pageSize: Number(get('pageSize') ?? 20),
  };
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };
  const branches = useQuery<Awaited<ReturnType<typeof branchesApi.list>>, ApiError>({
    queryKey: ['branches', 'list', query],
    queryFn: () => branchesApi.list(query),
    placeholderData: keepPreviousData,
  });
  const data = branches.data;
  const onSort = (field: BranchSortField) =>
    set({ sort: field, order: query.sort === field && query.order === 'asc' ? 'desc' : 'asc' });

  const columns = useMemo<DataTableColumn<BranchListItem>[]>(
    () => [
      {
        id: 'name',
        header: () => (
          <SortHeader
            label={l.columns.name}
            field="name"
            sort={query.sort}
            order={query.order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => (
          <div className="min-w-40">
            <Link
              to={`/branches/${row.original.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {row.original.name}
            </Link>
            <span className="block text-[11px] text-muted-foreground">
              {row.original.organization.name}
            </span>
          </div>
        ),
      },
      {
        id: 'city',
        header: () => (
          <SortHeader
            label={l.columns.city}
            field="city"
            sort={query.sort}
            order={query.order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => row.original.city ?? '—',
      },
      {
        id: 'type',
        header: l.columns.type,
        cell: ({ row }) => (
          <StatusBadge
            label={BRANCH_TYPE_LABELS[row.original.type]}
            tone={row.original.type === 'OWN' ? 'success' : 'info'}
          />
        ),
      },
      {
        id: 'address',
        header: l.columns.address,
        cell: ({ row }) => (
          <span className="line-clamp-2 min-w-36">{row.original.address ?? '—'}</span>
        ),
      },
      {
        id: 'administrator',
        header: l.columns.administrator,
        cell: ({ row }) => row.original.administrator?.fullName ?? '—',
      },
      {
        id: 'halls',
        header: l.columns.halls,
        cell: ({ row }) => <span className="tabular-nums">{row.original.counts.halls}</span>,
      },
      {
        id: 'groups',
        header: l.columns.groups,
        cell: ({ row }) => <span className="tabular-nums">{row.original.counts.groups}</span>,
      },
      {
        id: 'children',
        header: l.columns.children,
        cell: ({ row }) => <span className="tabular-nums">{row.original.counts.children}</span>,
      },
      {
        id: 'coaches',
        header: l.columns.coaches,
        cell: ({ row }) => <span className="tabular-nums">{row.original.counts.coaches}</span>,
      },
      {
        id: 'load',
        header: l.columns.load,
        cell: ({ row }) => <LoadValue load={row.original.load} compact />,
      },
      {
        id: 'attendance',
        header: l.columns.attendance,
        cell: ({ row }) => (
          <IntegrationValue compact value={row.original.attendance} render={(a) => a.rate ?? '—'} />
        ),
      },
      {
        id: 'revenue',
        header: l.columns.revenue,
        cell: ({ row }) => (
          <IntegrationValue
            compact
            value={row.original.revenue}
            render={(r) => formatMoney(r.amount)}
          />
        ),
      },
      {
        id: 'debt',
        header: l.columns.debt,
        cell: ({ row }) => (
          <IntegrationValue
            compact
            value={row.original.debt}
            render={(d) => formatMoney(d.amount)}
          />
        ),
      },
      {
        id: 'status',
        header: () => (
          <SortHeader
            label={l.columns.status}
            field="status"
            sort={query.sort}
            order={query.order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => (
          <StatusBadge
            label={BRANCH_STATUS_LABELS[row.original.status]}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{l.columns.actions}</span>,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link
              to={`/branches/${row.original.id}`}
              aria-label={`${l.open}: ${row.original.name}`}
            >
              <Eye aria-hidden />
            </Link>
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.sort, query.order, l],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={l.title}
        description={l.subtitle}
        actions={
          data?.abilities.create ? (
            <Button onClick={() => setCreateOpen(true)} data-testid="branch-create">
              <Plus aria-hidden />
              {l.add}
            </Button>
          ) : null
        }
      />
      <section className="surface space-y-3 p-4" aria-label="Фильтры">
        <SearchInput
          value={query.search ?? ''}
          onChange={(v) => set({ search: v })}
          placeholder={l.search}
          label={l.search}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <FilterSelect
            label={l.city}
            value={query.city ?? ALL}
            onChange={(v) => set({ city: v })}
            options={[
              { value: ALL, label: l.all },
              ...(data?.facets.cities ?? []).map((c) => ({ value: c, label: c })),
            ]}
          />
          <FilterSelect
            label={l.type}
            value={query.type ?? ALL}
            onChange={(v) => set({ type: v })}
            options={[
              { value: ALL, label: l.all },
              ...BRANCH_TYPES.map((t) => ({ value: t, label: BRANCH_TYPE_LABELS[t] })),
            ]}
          />
          <FilterSelect
            label={l.status}
            value={query.status ?? ALL}
            onChange={(v) => set({ status: v })}
            options={[
              { value: ALL, label: l.all },
              ...BRANCH_STATUSES.map((s) => ({ value: s, label: BRANCH_STATUS_LABELS[s] })),
            ]}
          />
          <FilterSelect
            label={l.administrator}
            value={query.administratorId ?? ALL}
            onChange={(v) => set({ administratorId: v })}
            options={[
              { value: ALL, label: l.all },
              ...(data?.facets.administrators ?? []).map((a) => ({
                value: a.id,
                label: a.fullName,
              })),
            ]}
          />
          <div className="space-y-1">
            <Label htmlFor="period-from" className="text-[11px] text-muted-foreground">
              {l.period}: с
            </Label>
            <DateField
              className="h-12 rounded-xl"
              clearable
              id="period-from"
              value={data?.period.from ?? query.from ?? ''}
              onChange={(v) => set({ from: v })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="period-to" className="text-[11px] text-muted-foreground">
              {l.period}: по
            </Label>
            <DateField
              className="h-12 rounded-xl"
              clearable
              id="period-to"
              value={data?.period.to ?? query.to ?? ''}
              onChange={(v) => set({ to: v })}
            />
          </div>
        </div>
      </section>
      <DataTable
        columns={columns}
        data={data?.items}
        getRowId={(r) => r.id}
        isLoading={branches.isLoading}
        error={branches.error}
        onRetry={() => void branches.refetch()}
        emptyTitle={l.empty}
        caption={l.title}
        footer={
          data ? (
            <Pagination
              page={data.meta.page}
              pageSize={data.meta.pageSize}
              total={data.meta.total}
              onPageChange={(p) => set({ page: String(p) })}
              onPageSizeChange={(s) => set({ pageSize: String(s), page: undefined })}
              entityLabel={l.entity}
            />
          ) : null
        }
      />
      {createOpen ? <BranchFormDialog open={createOpen} onOpenChange={setCreateOpen} /> : null}
    </div>
  );
}
