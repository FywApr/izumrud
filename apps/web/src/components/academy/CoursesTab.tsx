import {
  ACADEMY_COURSE_STATUSES,
  PERMISSIONS,
  type AcademyCourseStatus,
  type AcademyCourseView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ALL_VALUE, type ListFilters } from '@/components/checklists/list-filters';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { academyKeys } from './academy-utils';
import { CreateCourseDialog } from './CreateCourseDialog';

const TONE = { DRAFT: 'warning', PUBLISHED: 'success', ARCHIVED: 'neutral' } as const;

/** Реестр курсов: фильтры в адресе, создание черновика. Права и область данных проверяет сервер. */
export function CoursesTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().acad;
  const t = m.courses;
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const q = filters.get('q');
  const status = filters.get('status');
  const scope = filters.get('scope');
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [...academyKeys.courses, { q, status, scope, page, pageSize }],
    queryFn: () =>
      academyApi.listCourses({
        q: q || undefined,
        status: (status || undefined) as AcademyCourseStatus | undefined,
        scope: (scope || undefined) as 'NETWORK' | 'ORGANIZATION' | undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });
  const columns = useMemo<DataTableColumn<AcademyCourseView>[]>(
    () => [
      {
        id: 'title',
        header: t.columns.title,
        cell: ({ row }) => (
          <Link
            to={`/academy/courses/${row.original.id}`}
            className="font-semibold break-words hover:text-primary hover:underline"
          >
            {row.original.title}
          </Link>
        ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={m.courseStatus[row.original.status]}
            tone={TONE[row.original.status]}
          />
        ),
      },
      {
        id: 'scope',
        header: t.columns.scope,
        cell: ({ row }) => m.scope[row.original.scope],
      },
      {
        id: 'items',
        header: t.columns.items,
        cell: ({ row }) => <span className="tabular-nums">{row.original.itemsCount}</span>,
      },
      {
        id: 'test',
        header: t.columns.test,
        cell: ({ row }) =>
          row.original.hasTest
            ? `${t.hasTest}, ${
                row.original.passingPercent === null
                  ? t.thresholdNone
                  : t.threshold(row.original.passingPercent)
              }`
            : t.noTest,
      },
      {
        id: 'published',
        header: t.columns.published,
        cell: ({ row }) => formatDate(row.original.publishedAt),
      },
    ],
    [m, t],
  );
  const hasFilters = Boolean(q || status || scope);
  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput
            className="flex-1"
            value={q}
            onChange={(v) => filters.set({ q: v })}
            placeholder={t.search}
            label={t.search}
          />
          {can(PERMISSIONS.ACADEMY_MANAGE) ? (
            <Button type="button" onClick={() => setCreating(true)} data-testid="course-create">
              <Plus aria-hidden />
              {t.create}
            </Button>
          ) : null}
        </div>
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() => filters.set({ q: undefined, status: undefined, scope: undefined })}
        >
          <FilterSelect
            label={t.status}
            value={status || ALL_VALUE}
            onChange={(v) => filters.set({ status: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...ACADEMY_COURSE_STATUSES.map((s) => ({ value: s, label: m.courseStatus[s] })),
            ]}
          />
          <FilterSelect
            label={t.scope}
            value={scope || ALL_VALUE}
            onChange={(v) => filters.set({ scope: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              { value: 'NETWORK', label: m.scope.NETWORK },
              { value: 'ORGANIZATION', label: m.scope.ORGANIZATION },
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
        emptyTitle={hasFilters ? t.emptyFiltered : t.empty}
        emptyDescription={hasFilters ? undefined : t.emptyHint}
        caption={m.tabs.courses}
        columnClassName={{
          scope: 'hidden md:table-cell',
          items: 'hidden md:table-cell',
          published: 'hidden lg:table-cell',
        }}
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
      {creating ? <CreateCourseDialog onOpenChange={setCreating} /> : null}
    </div>
  );
}
