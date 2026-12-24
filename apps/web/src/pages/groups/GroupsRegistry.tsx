import {
  TRAINING_LEVEL_LABELS,
  TRAINING_LEVELS,
  type GroupListItem,
  type GroupListQuery,
  type TrainingLevel,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, Eye } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { SlotsSummary } from '@/components/schedule/schedule-ui';
import { Button } from '@/components/ui/button';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { groupsRegistryApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';

const ALL = '__all__';
type Sort = NonNullable<GroupListQuery['sort']>;

/**
 * Реестр групп (ТЗ 2.1.18, 2.1.19): поиск, фильтры филиала, тренера, направления, уровня и статуса,
 * сортировка и пагинация. Дети — уникальные дети с действующими услугами.
 */
export function GroupsRegistry() {
  const m = useMessages().sch;
  const r = m.groups;
  const c = r.columns;
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? undefined;
  const query: GroupListQuery & { mine?: boolean } = {
    mine: get('mine') === '1' ? true : undefined,
    search: get('search'),
    branchId: get('branchId'),
    coachId: get('coachId'),
    directionId: get('directionId'),
    level: get('level') as TrainingLevel | undefined,
    status: (get('status') as 'ACTIVE' | 'ARCHIVED' | undefined) ?? 'ACTIVE',
    sort: (get('sort') as Sort | undefined) ?? 'branch',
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
  const list = useQuery({
    queryKey: ['groups', 'registry', query],
    queryFn: () => groupsRegistryApi.list(query),
    placeholderData: keepPreviousData,
  });
  const branches = useQuery({
    queryKey: ['access-branches', 'groups.read'],
    queryFn: () => accessBranchesApi.list('groups.read'),
  });
  const coaches = useQuery({
    queryKey: ['coaches', query.branchId],
    queryFn: () => catalogApi.coaches({ branchId: query.branchId }),
  });
  const directions = useQuery({ queryKey: ['directions'], queryFn: () => catalogApi.directions() });

  const sortHeader = (label: string, field: Sort) => {
    const active = query.sort === field;
    const Icon = !active ? ArrowUpDown : query.order === 'asc' ? ArrowUp : ArrowDown;
    return () => (
      <button
        type="button"
        className="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-foreground"
        aria-label={`${label}: сортировка`}
        onClick={() =>
          set({ sort: field, order: active && query.order === 'asc' ? 'desc' : 'asc' })
        }
      >
        {label}
        <Icon className={active ? 'size-3.5 text-primary' : 'size-3.5 opacity-50'} aria-hidden />
      </button>
    );
  };

  const columns = useMemo<DataTableColumn<GroupListItem>[]>(
    () => [
      {
        id: 'name',
        header: sortHeader(c.name, 'name'),
        cell: ({ row }) => (
          <div className="min-w-36">
            <Link
              to={`/groups/${row.original.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {row.original.name}
            </Link>
            {row.original.isCompetitive ? (
              <span className="block text-[11px] text-muted-foreground">{r.competitive}</span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'branch',
        header: sortHeader(c.branch, 'branch'),
        cell: ({ row }) => row.original.branch.name,
      },
      { id: 'direction', header: c.direction, cell: ({ row }) => row.original.direction.name },
      {
        id: 'level',
        header: c.level,
        cell: ({ row }) => (
          <span className="min-w-28 break-words">
            {[row.original.level, ...row.original.additionalLevels]
              .map((l) => TRAINING_LEVEL_LABELS[l])
              .join(' + ')}
          </span>
        ),
      },
      {
        id: 'coach',
        header: sortHeader(c.coach, 'coach'),
        cell: ({ row }) => row.original.coach.fullName,
      },
      {
        id: 'hall',
        header: c.hall,
        cell: ({ row }) => (
          <Link
            to={`/halls/${row.original.hall.id}`}
            className="hover:text-primary hover:underline"
          >
            {row.original.hall.name}
          </Link>
        ),
      },
      {
        id: 'schedule',
        header: c.schedule,
        cell: ({ row }) => <SlotsSummary slots={row.original.slots} className="text-xs" />,
      },
      {
        id: 'children',
        header: sortHeader(c.children, 'children'),
        cell: ({ row }) => <span className="tabular-nums">{row.original.children}</span>,
      },
      {
        id: 'capacity',
        header: c.capacity,
        cell: ({ row }) => <span className="tabular-nums">{row.original.capacity}</span>,
      },
      {
        id: 'free',
        header: sortHeader(c.free, 'free'),
        cell: ({ row }) => (
          <span
            className={
              row.original.freePlaces === 0
                ? 'font-medium text-rose-700 tabular-nums'
                : 'tabular-nums'
            }
          >
            {row.original.freePlaces}
          </span>
        ),
      },
      {
        id: 'attendance',
        header: sortHeader(c.attendance, 'attendance'),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums" title={r.attendanceHint}>
            {row.original.attendanceRate === null ? m.noData : `${row.original.attendanceRate}%`}
          </span>
        ),
      },
      {
        id: 'status',
        header: c.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.status === 'ACTIVE' ? 'Действует' : 'Архив'}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Действия</span>,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/groups/${row.original.id}`} aria-label={`${r.open}: ${row.original.name}`}>
              <Eye aria-hidden />
            </Link>
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.sort, query.order, m],
  );

  return (
    <div className="space-y-3">
      <section className="surface space-y-3 p-3" aria-label="Фильтры">
        <MyGroupsToggle
          value={query.mine === true}
          onChange={(v) => set({ mine: v ? '1' : undefined })}
        />
        <SearchInput
          value={query.search ?? ''}
          onChange={(v) => set({ search: v })}
          placeholder={r.search}
          label={r.search}
        />
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <FilterSelect
            className="w-full lg:w-full lg:max-w-none"
            label={r.branch}
            value={query.branchId ?? ALL}
            onChange={(v) => set({ branchId: v, coachId: undefined })}
            options={[
              { value: ALL, label: m.all },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <FilterSelect
            className="w-full lg:w-full lg:max-w-none"
            label={r.coach}
            value={query.coachId ?? ALL}
            onChange={(v) => set({ coachId: v })}
            options={[
              { value: ALL, label: m.all },
              ...(coaches.data ?? []).map((x) => ({ value: x.id, label: x.fullName })),
            ]}
          />
          <FilterSelect
            className="w-full lg:w-full lg:max-w-none"
            label={r.direction}
            value={query.directionId ?? ALL}
            onChange={(v) => set({ directionId: v })}
            options={[
              { value: ALL, label: m.all },
              ...(directions.data ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
          <FilterSelect
            className="w-full lg:w-full lg:max-w-none"
            label={r.level}
            value={query.level ?? ALL}
            onChange={(v) => set({ level: v })}
            options={[
              { value: ALL, label: m.all },
              ...TRAINING_LEVELS.map((l) => ({ value: l, label: TRAINING_LEVEL_LABELS[l] })),
            ]}
          />
          <FilterSelect
            className="w-full lg:w-full lg:max-w-none"
            label={r.status}
            value={query.status ?? 'ACTIVE'}
            onChange={(v) => set({ status: v === 'ACTIVE' ? undefined : v })}
            options={[
              { value: 'ACTIVE', label: 'Действующие' },
              { value: 'ARCHIVED', label: 'Архив' },
            ]}
          />
        </div>
      </section>
      <DataTable
        columns={columns}
        data={list.data?.items ?? []}
        getRowId={(x) => x.id}
        isLoading={list.isLoading}
        error={list.error}
        emptyTitle={r.empty}
        caption={r.registry}
      />
      {list.data ? (
        <Pagination
          page={list.data.meta.page}
          pageSize={list.data.meta.pageSize}
          total={list.data.meta.total}
          onPageChange={(p) => set({ page: String(p) })}
          onPageSizeChange={(s) => set({ pageSize: String(s) })}
          entityLabel="групп"
        />
      ) : null}
    </div>
  );
}
