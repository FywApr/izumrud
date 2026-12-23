import { PERMISSIONS, type AcademyAttestationView } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ListFilters } from '@/components/checklists/list-filters';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { academyKeys } from './academy-utils';
import { AttestationDialog } from './AttestationDialog';

/** Записи ручной аттестации; добавлять может только область «Сеть» (academy.attest). */
export function AttestationsTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().acad;
  const t = m.attest;
  const { canNetwork } = useAuth();
  const canAttest = canNetwork(PERMISSIONS.ACADEMY_ATTEST);
  const [adding, setAdding] = useState(false);
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [...academyKeys.attestations, { page, pageSize }],
    queryFn: () => academyApi.listAttestations({ page, pageSize }),
    placeholderData: keepPreviousData,
  });
  const courses = useQuery({
    queryKey: [...academyKeys.courses, 'options'],
    queryFn: () => academyApi.listCourses({ pageSize: 100 }),
    staleTime: 30_000,
  });
  const courseName = useMemo(
    () => new Map((courses.data?.items ?? []).map((c) => [c.id, c.title])),
    [courses.data],
  );
  const columns = useMemo<DataTableColumn<AcademyAttestationView>[]>(
    () => [
      {
        id: 'employee',
        header: t.columns.employee,
        cell: ({ row }) => <span className="font-medium">{row.original.employee.fullName}</span>,
      },
      {
        id: 'course',
        header: t.columns.course,
        cell: ({ row }) =>
          row.original.courseId ? (courseName.get(row.original.courseId) ?? '—') : t.noCourse,
      },
      {
        id: 'result',
        header: t.columns.result,
        cell: ({ row }) => (
          <StatusBadge
            label={m.results[row.original.result]}
            tone={row.original.result === 'PASSED' ? 'success' : 'danger'}
          />
        ),
      },
      {
        id: 'date',
        header: t.columns.date,
        cell: ({ row }) => formatDate(row.original.attestedOn),
      },
      {
        id: 'comment',
        header: t.columns.comment,
        cell: ({ row }) => <span className="break-words">{row.original.comment ?? '—'}</span>,
      },
      {
        id: 'author',
        header: t.columns.author,
        cell: ({ row }) => row.original.recordedBy.fullName,
      },
    ],
    [m, t, courseName],
  );
  return (
    <div className="space-y-4">
      <div className="surface flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <p className="flex-1 text-sm text-muted-foreground">{canAttest ? t.hint : t.networkOnly}</p>
        {canAttest ? (
          <Button type="button" onClick={() => setAdding(true)} data-testid="attest-open">
            <Plus aria-hidden />
            {t.add}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={m.tabs.attestations}
        columnClassName={{
          course: 'hidden md:table-cell',
          comment: 'hidden lg:table-cell',
          author: 'hidden lg:table-cell',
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
      {adding ? <AttestationDialog onOpenChange={setAdding} /> : null}
    </div>
  );
}
