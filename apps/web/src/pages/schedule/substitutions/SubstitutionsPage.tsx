import { DateField } from '@/components/common/DateField';
import {
  PERMISSIONS,
  SUBSTITUTION_DISPLAY_LABELS,
  SUBSTITUTION_DISPLAY_STATUSES,
} from '@izumrud/shared';
import type { SubstitutionDisplayStatus, SubstitutionView } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterBox, FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { LessonSheet } from '@/components/schedule/LessonSheet';
import { ruDate } from '@/components/schedule/schedule-dates';
import {
  ConfirmationCell,
  SubstitutionActions,
  SubstitutionStatusBadge,
} from '@/components/schedule/substitution-ui';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { substitutionsApi } from '@/shared/api/substitutions-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const ALL = '__all__';
const PAGE_SIZES = [20, 50, 100];

/** Журнал замен тренеров (ТЗ 2.3.5). Фильтры — в URL; область данных проверяет сервер. */
export function SubstitutionsPage() {
  const s = useMessages().subs;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(null);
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
  const query = {
    status: get('status') as SubstitutionDisplayStatus | undefined,
    branchId: get('branchId'),
    coachId: get('coachId'),
    from: get('from'),
    to: get('to'),
    mine: get('mine') === 'true' ? true : undefined,
  };
  const list = useQuery({
    queryKey: ['substitutions', 'list', query, page, pageSize],
    queryFn: () => substitutionsApi.list({ ...query, page, pageSize }),
    placeholderData: keepPreviousData,
  });
  const branches = useQuery({
    queryKey: ['access-branches', 'substitutions'],
    queryFn: async () => {
      const perms = [
        PERMISSIONS.SCHEDULE_READ,
        PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE,
        PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE,
        PERMISSIONS.SCHEDULE_READ_OWN,
        PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN,
      ].filter((p) => can(p));
      const all = await Promise.all(perms.map((p) => accessBranchesApi.list(p)));
      return [...new Map(all.flat().map((b) => [b.id, b])).values()];
    },
  });
  const coaches = useQuery({
    queryKey: ['coaches', query.branchId],
    queryFn: () => catalogApi.coaches({ branchId: query.branchId }),
    enabled: can(PERMISSIONS.GROUPS_READ),
  });
  const rows = list.data?.items;
  const total = list.data?.meta.total ?? 0;

  const columns = useMemo<DataTableColumn<SubstitutionView>[]>(
    () => [
      {
        id: 'date',
        header: s.columns.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {ruDate(row.original.date)}
            <span className="block text-xs text-muted-foreground">
              {row.original.startTime}–{row.original.endTime}
            </span>
          </span>
        ),
      },
      {
        id: 'lesson',
        header: s.columns.lesson,
        cell: ({ row }) => (
          <button
            type="button"
            className="min-w-32 text-left break-words text-primary underline-offset-2 hover:underline"
            onClick={() => setOpenId(row.original.lessonId)}
            aria-label={`${s.open}: ${row.original.lessonTitle}`}
          >
            {row.original.groupName ?? row.original.lessonTitle}
            <span className="block text-xs text-muted-foreground">{row.original.branchName}</span>
          </button>
        ),
      },
      {
        id: 'replaced',
        header: s.columns.replaced,
        cell: ({ row }) => (
          <span className="min-w-28 break-words">{row.original.replacedCoach.fullName}</span>
        ),
      },
      {
        id: 'substitute',
        header: s.columns.substitute,
        cell: ({ row }) => (
          <span className="min-w-28 break-words">{row.original.substituteCoach.fullName}</span>
        ),
      },
      {
        id: 'basis',
        header: s.columns.basis,
        cell: ({ row }) => (
          <span className="block min-w-32 max-w-60 break-words">{row.original.basis}</span>
        ),
      },
      {
        id: 'status',
        header: s.columns.status,
        cell: ({ row }) => <SubstitutionStatusBadge status={row.original.displayStatus} />,
      },
      {
        id: 'substituteConfirmation',
        header: s.columns.substituteConfirmation,
        cell: ({ row }) => <ConfirmationCell value={row.original.substituteConfirmation} />,
      },
      {
        id: 'methodistConfirmation',
        header: s.columns.methodistConfirmation,
        cell: ({ row }) => <ConfirmationCell value={row.original.methodistConfirmation} />,
      },
      {
        id: 'actions',
        header: s.columns.actions,
        cell: ({ row }) => <SubstitutionActions sub={row.original} size="xs" />,
      },
    ],
    [s],
  );

  const hasFilters = Object.values(query).some((v) => v !== undefined);
  return (
    <div className="space-y-5">
      <PageHeader title={s.title} description={s.subtitle} />
      <FilterBar
        hasActiveFilters={hasFilters}
        onReset={() => setParams(new URLSearchParams(), { replace: true })}
      >
        <FilterSelect
          label={s.filters.status}
          value={query.status ?? ALL}
          onChange={(v) => set({ status: v })}
          options={[
            { value: ALL, label: s.filters.allStatuses },
            ...SUBSTITUTION_DISPLAY_STATUSES.map((st) => ({
              value: st,
              label: SUBSTITUTION_DISPLAY_LABELS[st],
            })),
          ]}
        />
        <FilterSelect
          label={s.filters.branch}
          value={query.branchId ?? ALL}
          onChange={(v) => set({ branchId: v, coachId: undefined })}
          options={[
            { value: ALL, label: s.filters.allBranches },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        {can(PERMISSIONS.GROUPS_READ) ? (
          <FilterSelect
            label={s.filters.coach}
            value={query.coachId ?? ALL}
            onChange={(v) => set({ coachId: v })}
            options={[
              { value: ALL, label: s.filters.allCoaches },
              ...(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName })),
            ]}
          />
        ) : null}
        <FilterBox label={s.filters.from}>
          <DateField
            clearable
            aria-label={s.filters.from}
            value={query.from ?? ''}
            onChange={(v) => set({ from: v })}
            className="h-6 w-full border-0 p-0 shadow-none"
          />
        </FilterBox>
        <FilterBox label={s.filters.to}>
          <DateField
            clearable
            aria-label={s.filters.to}
            value={query.to ?? ''}
            onChange={(v) => set({ to: v })}
            className="h-6 w-full border-0 p-0 shadow-none"
          />
        </FilterBox>
        <label className="flex h-12 items-center gap-2 rounded-xl border bg-card px-3 text-sm">
          <Checkbox
            checked={query.mine === true}
            onCheckedChange={(c) => set({ mine: c === true ? 'true' : undefined })}
          />
          {s.filters.mine}
        </label>
      </FilterBar>
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        isLoading={list.isPending}
        error={list.isError ? (list.error as Error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={s.empty}
        emptyDescription={s.emptyText}
        caption={s.title}
      />
      {rows && rows.length > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          entityLabel={s.entity}
          pageSizeOptions={PAGE_SIZES}
          onPageChange={(p) => set({ page: String(p) })}
          onPageSizeChange={(n) => set({ size: String(n) })}
        />
      ) : page > 1 && list.isSuccess ? (
        <Button variant="outline" size="sm" onClick={() => set({ page: String(page - 1) })}>
          {s.back}
        </Button>
      ) : null}
      <LessonSheet lessonId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
