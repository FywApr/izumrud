import { DateField } from '@/components/common/DateField';
import {
  PERMISSIONS,
  TIME_ENTRY_STATUSES,
  TIME_ENTRY_STATUS_LABELS,
  type TimeEntryStatus,
  type TimeEntryView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { ALL_VALUE, type ListFilters } from '@/components/checklists/list-filters';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterBox, FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { Button } from '@/components/ui/button';
import { branchesApi } from '@/shared/api/branches-api';
import { employeesApi } from '@/shared/api/employees-api';
import { timesheetApi } from '@/shared/api/timesheet-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { EntriesTable } from './EntriesTable';
import { CorrectionDialog, HistoryDialog, ManualEntryDialog } from './EntryDialogs';
import { ReportTable } from './ReportTable';
import { daysBetween, MAX_REPORT_DAYS, shiftDate, timesheetKeys } from './timesheet-utils';

/** Табель для руководителя: записи по филиалу и датам, план/факт сотрудника, ручной ввод и исправления. */
export function ManagerSheet({ filters }: { filters: ListFilters }) {
  const t = useMessages().tsh;
  const s = t.sheet;
  const { can } = useAuth();
  const manage = can(PERMISSIONS.TIMESHEET_MANAGE);
  const today = todayInAlmaty();
  const branchId = filters.get('branch');
  const employeeId = filters.get('employee');
  const status = filters.get('estatus');
  const from = filters.get('from') || shiftDate(today, -6);
  const to = filters.get('to') || today;
  const { page, pageSize } = filters;
  const [adding, setAdding] = useState(false);
  const [correcting, setCorrecting] = useState<TimeEntryView | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const rangeError =
    from > to ? s.rangeInvalid : daysBetween(from, to) > MAX_REPORT_DAYS ? s.rangeTooLong : null;

  const branches = useQuery({
    queryKey: ['timesheet', 'branches'],
    queryFn: () => branchesApi.list({ status: 'ACTIVE', pageSize: 100 }),
    staleTime: 60_000,
  });
  const employees = useQuery({
    queryKey: ['timesheet', 'employees', branchId],
    queryFn: () => employeesApi.list({ branchId: branchId || undefined, pageSize: 100 }),
    staleTime: 30_000,
  });
  const entries = useQuery({
    queryKey: [
      ...timesheetKeys.entries,
      { branchId, employeeId, status, from, to, page, pageSize },
    ],
    queryFn: () =>
      timesheetApi.list({
        branchId: branchId || undefined,
        employeeId: employeeId || undefined,
        status: (status || undefined) as TimeEntryStatus | undefined,
        from,
        to,
        page,
        pageSize,
      }),
    enabled: !rangeError,
    placeholderData: keepPreviousData,
  });
  const report = useQuery({
    queryKey: timesheetKeys.report(employeeId, from, to),
    queryFn: () => timesheetApi.report({ employeeId, from, to }),
    enabled: Boolean(employeeId) && !rangeError,
  });
  const hasFilters = Boolean(
    branchId || employeeId || status || filters.get('from') || filters.get('to'),
  );
  return (
    <div className="space-y-6">
      <section className="surface space-y-3 p-4" aria-label={s.filters}>
        {manage ? (
          <div className="flex justify-end">
            <Button type="button" onClick={() => setAdding(true)} data-testid="manual-open">
              <Plus aria-hidden />
              {s.add}
            </Button>
          </div>
        ) : null}
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() =>
            filters.set({
              branch: undefined,
              employee: undefined,
              estatus: undefined,
              from: undefined,
              to: undefined,
            })
          }
        >
          <FilterSelect
            label={s.branch}
            value={branchId || ALL_VALUE}
            onChange={(v) => filters.set({ branch: v, employee: undefined })}
            options={[
              { value: ALL_VALUE, label: s.allBranches },
              ...(branches.data?.items ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <FilterSelect
            label={s.employee}
            value={employeeId || ALL_VALUE}
            onChange={(v) => filters.set({ employee: v })}
            options={[
              { value: ALL_VALUE, label: s.allEmployees },
              ...(employees.data?.items ?? []).map((e) => ({ value: e.id, label: e.fullName })),
            ]}
          />
          <FilterSelect
            label={s.status}
            value={status || ALL_VALUE}
            onChange={(v) => filters.set({ estatus: v })}
            options={[
              { value: ALL_VALUE, label: s.all },
              ...TIME_ENTRY_STATUSES.map((x) => ({ value: x, label: TIME_ENTRY_STATUS_LABELS[x] })),
            ]}
          />
          <FilterBox label={s.from}>
            <DateField
              clearable
              value={from}
              max={to}
              onChange={(v) => filters.set({ from: v })}
              aria-label={s.from}
              className="h-auto border-0 p-0 shadow-none"
            />
          </FilterBox>
          <FilterBox label={s.to}>
            <DateField
              clearable
              value={to}
              min={from}
              onChange={(v) => filters.set({ to: v })}
              aria-label={s.to}
              className="h-auto border-0 p-0 shadow-none"
            />
          </FilterBox>
        </FilterBar>
        {employees.isError ? (
          <p role="alert" className="text-xs text-destructive">
            {s.employeesError}
          </p>
        ) : null}
        {rangeError ? (
          <p role="alert" className="text-sm text-destructive">
            {rangeError}
          </p>
        ) : null}
      </section>

      <section className="space-y-3" aria-labelledby="ts-entries">
        <h2 id="ts-entries" className="text-base font-semibold">
          {s.entriesTitle}
        </h2>
        <EntriesTable
          items={entries.data?.items}
          isLoading={entries.isLoading}
          error={entries.error}
          onRetry={() => void entries.refetch()}
          emptyTitle={s.empty}
          emptyDescription={s.emptyHint}
          caption={s.entriesTitle}
          showEmployee
          actions={(e) => (
            <span className="flex flex-wrap gap-2">
              {manage ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setCorrecting(e)}>
                  <Pencil aria-hidden />
                  {s.correct}
                  <span className="sr-only"> {e.employee.fullName}</span>
                </Button>
              ) : null}
              {e.correctionsCount > 0 ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setHistory(e.id)}>
                  <History aria-hidden />
                  {s.history}
                  <span className="sr-only"> {e.employee.fullName}</span>
                </Button>
              ) : null}
            </span>
          )}
          footer={
            entries.data ? (
              <Pagination
                page={entries.data.meta.page}
                pageSize={entries.data.meta.pageSize}
                total={entries.data.meta.total}
                onPageChange={(p) => filters.set({ page: String(p) })}
                onPageSizeChange={(n) => filters.set({ pageSize: String(n), page: undefined })}
                entityLabel={s.entity}
              />
            ) : null
          }
        />
      </section>

      <section className="space-y-3" aria-labelledby="ts-report">
        <h2 id="ts-report" className="text-base font-semibold">
          {s.reportTitle}
        </h2>
        {!employeeId ? (
          <p className="text-sm text-muted-foreground">{s.reportNeedEmployee}</p>
        ) : report.isLoading ? (
          <LoadingSkeleton variant="table" />
        ) : report.isError ? (
          <ErrorState
            title={t.mine.reportLoadError}
            error={report.error}
            onRetry={() => void report.refetch()}
          />
        ) : report.data ? (
          <ReportTable report={report.data} />
        ) : null}
      </section>
      {adding ? <ManualEntryDialog onOpenChange={setAdding} /> : null}
      {correcting ? (
        <CorrectionDialog entry={correcting} onOpenChange={(o) => !o && setCorrecting(null)} />
      ) : null}
      {history ? (
        <HistoryDialog entryId={history} onOpenChange={(o) => !o && setHistory(null)} />
      ) : null}
    </div>
  );
}
