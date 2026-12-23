import {
  ACADEMY_ASSIGNMENT_STATUSES,
  type AcademyAssignmentStatus,
  type AcademyAssignmentView,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ALL_VALUE, type ListFilters } from '@/components/checklists/list-filters';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { academyKeys } from './academy-utils';
import { AssignDialog } from './AssignDialog';
import { AssignmentProgress, CertificateButton } from './AssignmentBits';

const TONE = { NOT_STARTED: 'neutral', IN_PROGRESS: 'info', COMPLETED: 'success' } as const;

export function AssignmentStatusBadges({ a }: { a: AcademyAssignmentView }) {
  const m = useMessages().acad;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {a.cancelledAt ? (
        <StatusBadge label={m.assignments.cancelledMark} tone="neutral" />
      ) : (
        <StatusBadge label={m.statuses[a.status]} tone={TONE[a.status]} />
      )}
      {a.overdue && !a.cancelledAt ? <StatusBadge label={m.overdue} tone="danger" /> : null}
    </span>
  );
}

/** Таблица прогресса назначений для руководителя: статусы, просрочка, отмена, сертификат. */
export function AssignmentsTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().acad;
  const t = m.assignments;
  const qc = useQueryClient();
  const [assigning, setAssigning] = useState(false);
  const status = filters.get('astatus');
  const overdue = filters.get('overdue') === '1';
  const cancelled = filters.get('cancelled') === '1';
  const courseId = filters.get('course');
  const { page, pageSize } = filters;
  const courses = useQuery({
    queryKey: [...academyKeys.courses, 'options'],
    queryFn: () => academyApi.listCourses({ pageSize: 100 }),
    staleTime: 30_000,
  });
  const query = useQuery({
    queryKey: [
      ...academyKeys.assignments,
      { status, overdue, cancelled, courseId, page, pageSize },
    ],
    queryFn: () =>
      academyApi.listAssignments({
        status: (status || undefined) as AcademyAssignmentStatus | undefined,
        overdue: overdue || undefined,
        includeCancelled: cancelled || undefined,
        courseId: courseId || undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => academyApi.cancelAssignment(id),
    onSuccess: async () => {
      toast.success(t.cancelDone);
      await qc.invalidateQueries({ queryKey: academyKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.cancelFailed)),
  });
  const columns = useMemo<DataTableColumn<AcademyAssignmentView>[]>(
    () => [
      {
        id: 'employee',
        header: t.columns.employee,
        cell: ({ row }) => <span className="font-medium">{row.original.employee.fullName}</span>,
      },
      { id: 'course', header: t.columns.course, cell: ({ row }) => row.original.courseTitle },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => <AssignmentStatusBadges a={row.original} />,
      },
      {
        id: 'progress',
        header: t.columns.progress,
        cell: ({ row }) => <AssignmentProgress a={row.original} />,
      },
      {
        id: 'due',
        header: t.columns.due,
        cell: ({ row }) => (row.original.dueAt ? formatDate(row.original.dueAt) : '—'),
      },
      {
        id: 'test',
        header: t.columns.test,
        cell: ({ row }) => (row.original.hasTest ? t.attempts(row.original.attemptsCount) : '—'),
      },
      {
        id: 'actions',
        header: t.columns.actions,
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-2">
            {row.original.certificateId ? (
              <CertificateButton
                id={row.original.certificateId}
                label={`${t.certificate}: ${row.original.employee.fullName}`}
                text={t.certificate}
              />
            ) : null}
            {!row.original.cancelledAt && row.original.status !== 'COMPLETED' ? (
              <ConfirmDialog
                trigger={
                  <Button type="button" variant="outline" size="sm" disabled={cancel.isPending}>
                    {t.cancel}
                    <span className="sr-only">
                      {' '}
                      {row.original.employee.fullName}, {row.original.courseTitle}
                    </span>
                  </Button>
                }
                title={t.cancelTitle}
                description={t.cancelText}
                destructive
                onConfirm={() => cancel.mutateAsync(row.original.id).catch(() => undefined)}
              />
            ) : null}
          </span>
        ),
      },
    ],
    [t, cancel],
  );
  const hasFilters = Boolean(status || overdue || cancelled || courseId);
  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <div className="flex justify-end">
          <Button type="button" onClick={() => setAssigning(true)} data-testid="assign-open">
            <Plus aria-hidden />
            {t.assign}
          </Button>
        </div>
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() =>
            filters.set({
              astatus: undefined,
              overdue: undefined,
              cancelled: undefined,
              course: undefined,
            })
          }
        >
          <FilterSelect
            label={t.course}
            value={courseId || ALL_VALUE}
            onChange={(v) => filters.set({ course: v })}
            options={[
              { value: ALL_VALUE, label: t.allCourses },
              ...(courses.data?.items ?? []).map((c) => ({ value: c.id, label: c.title })),
            ]}
          />
          <FilterSelect
            label={t.status}
            value={status || ALL_VALUE}
            onChange={(v) => filters.set({ astatus: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...ACADEMY_ASSIGNMENT_STATUSES.map((s) => ({ value: s, label: m.statuses[s] })),
            ]}
          />
          <FilterSelect
            label={m.overdue}
            value={overdue ? '1' : '0'}
            onChange={(v) => filters.set({ overdue: v === '1' ? '1' : undefined })}
            options={[
              { value: '0', label: t.all },
              { value: '1', label: t.overdueOnly },
            ]}
          />
          <FilterSelect
            label={t.cancelled}
            value={cancelled ? '1' : '0'}
            onChange={(v) => filters.set({ cancelled: v === '1' ? '1' : undefined })}
            options={[
              { value: '0', label: t.all },
              { value: '1', label: t.cancelled },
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
        caption={m.tabs.assignments}
        columnClassName={{
          course: 'hidden md:table-cell',
          due: 'hidden lg:table-cell',
          test: 'hidden lg:table-cell',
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
      {assigning ? <AssignDialog onOpenChange={setAssigning} /> : null}
    </div>
  );
}
