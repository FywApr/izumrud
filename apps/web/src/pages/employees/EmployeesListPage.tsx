import {
  EMPLOYEE_DOCUMENT_STATUSES,
  EMPLOYEE_STATUSES,
  EMPLOYEE_WORK_FORMATS,
  PERMISSIONS,
  type EmployeeSortField,
  type EmployeeSummaryView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Eye,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { accessApi } from '@/shared/api/endpoints';
import { employeesApi } from '@/shared/api/employees-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { parseEmployeeQuery } from './employee-query';
import { EmployeeFormDialog } from './EmployeeFormDialog';
import { DocumentStatusBadge, EmployeeStatusBadge } from './employee-ui';
import { useBranchOptions, useDepartmentOptions, usePositionOptions } from './employee-queries';

const ALL = '__all__';
const UTC = { timeZone: 'UTC' } as const;

function SortHeader({
  label,
  field,
  sort,
  order,
  onSort,
}: {
  label: string;
  field: EmployeeSortField;
  sort: EmployeeSortField;
  order: 'asc' | 'desc';
  onSort: (f: EmployeeSortField) => void;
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
 * Единая база сотрудников (ТЗ 2.3.1): поиск, фильтры (только те, что поддерживает API),
 * серверные сортировка и пагинация. Фильтр «Статус обучения» не показывается — модуль обучения
 * ещё не реализован.
 */
export function EmployeesListPage() {
  const m = useMessages();
  const e = m.emp;
  const l = e.list;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const query = parseEmployeeQuery(params);
  const sort = query.sort ?? 'name';
  const order = query.order ?? 'asc';

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  const employees = useQuery<Awaited<ReturnType<typeof employeesApi.list>>, ApiError>({
    queryKey: ['employees', 'list', query],
    queryFn: () => employeesApi.list(query),
    placeholderData: keepPreviousData,
  });
  const data = employees.data;

  const canRoles = can(PERMISSIONS.ACCESS_READ);
  const canDocs =
    can(PERMISSIONS.EMPLOYEES_DOCUMENTS_READ) || can(PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ);
  const branches = useBranchOptions();
  const departments = useDepartmentOptions();
  const positions = usePositionOptions();
  const roles = useQuery({
    queryKey: ['access', 'roles'],
    queryFn: () => accessApi.roles(),
    enabled: canRoles,
    staleTime: 60_000,
  });
  const managers = useQuery({
    queryKey: ['employees', 'managers', 'ACTIVE'],
    queryFn: () => employeesApi.list({ status: 'ACTIVE', pageSize: 100, sort: 'name' }),
    staleTime: 60_000,
  });

  const onSort = (field: EmployeeSortField) =>
    set({ sort: field, order: sort === field && order === 'asc' ? 'desc' : 'asc' });

  const activeCount = [
    query.branchId,
    query.departmentId,
    query.positionId,
    query.managerId,
    query.roleCode,
    query.status,
    query.workFormat,
    query.documentStatus,
    query.hasAccess,
    query.hasSchedule,
  ].filter((v) => v !== undefined).length;

  const columns = useMemo<DataTableColumn<EmployeeSummaryView>[]>(
    () => [
      {
        id: 'name',
        header: () => (
          <SortHeader
            label={l.columns.name}
            field="name"
            sort={sort}
            order={order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => (
          <div className="min-w-40">
            <Link
              to={`/employees/${row.original.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {row.original.fullName}
            </Link>
            {row.original.isCoach ? (
              <span className="block text-[11px] text-muted-foreground">{e.card.coachBadge}</span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'personnelNumber',
        header: () => (
          <SortHeader
            label={l.columns.personnelNumber}
            field="personnelNumber"
            sort={sort}
            order={order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap">{row.original.personnelNumber}</span>
        ),
      },
      {
        id: 'status',
        header: l.columns.status,
        cell: ({ row }) => <EmployeeStatusBadge status={row.original.status} />,
      },
      {
        id: 'position',
        header: l.columns.position,
        cell: ({ row }) => row.original.position?.name ?? '—',
      },
      {
        id: 'department',
        header: l.columns.department,
        cell: ({ row }) => row.original.department?.name ?? '—',
      },
      {
        id: 'branch',
        header: l.columns.branch,
        cell: ({ row }) => row.original.branch?.name ?? '—',
      },
      {
        id: 'manager',
        header: l.columns.manager,
        cell: ({ row }) =>
          row.original.manager ? (
            <Link
              to={`/employees/${row.original.manager.id}`}
              className="hover:text-primary hover:underline"
            >
              {row.original.manager.name}
            </Link>
          ) : (
            '—'
          ),
      },
      {
        id: 'phone',
        header: l.columns.phone,
        cell: ({ row }) =>
          row.original.contactsHidden ? (
            <span className="text-muted-foreground" title={l.contactsHiddenLong}>
              {l.contactsHidden}
            </span>
          ) : (
            <span className="whitespace-nowrap">{row.original.phone ?? '—'}</span>
          ),
      },
      {
        id: 'email',
        header: l.columns.email,
        cell: ({ row }) =>
          row.original.contactsHidden ? (
            <span className="text-muted-foreground" title={l.contactsHiddenLong}>
              {l.contactsHidden}
            </span>
          ) : (
            <span className="break-all">{row.original.email ?? '—'}</span>
          ),
      },
      {
        id: 'hiredOn',
        header: () => (
          <SortHeader
            label={l.columns.hiredOn}
            field="hiredOn"
            sort={sort}
            order={order}
            onSort={onSort}
          />
        ),
        cell: ({ row }) => formatDate(row.original.hiredOn, UTC),
      },
      {
        id: 'documents',
        header: l.columns.documents,
        cell: ({ row }) =>
          row.original.documentStatus ? (
            <DocumentStatusBadge status={row.original.documentStatus} />
          ) : (
            <span className="text-muted-foreground" title={l.documentsHidden}>
              —
            </span>
          ),
      },
      {
        id: 'access',
        header: l.columns.access,
        cell: ({ row }) =>
          row.original.hasSystemAccess ? (
            <span title={row.original.roles.map((r) => r.name).join(', ')}>{l.accountShort}</span>
          ) : (
            <span className="text-muted-foreground">{l.noAccountShort}</span>
          ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{l.columns.actions}</span>,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link
              to={`/employees/${row.original.id}`}
              aria-label={`${e.open}: ${row.original.fullName}`}
            >
              <Eye aria-hidden />
            </Link>
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sort, order, l, e],
  );

  const allOption = { value: ALL, label: l.all };
  const managerOptions = [...(managers.data?.items ?? [])].map((x) => ({
    value: x.id,
    label: x.fullName,
  }));
  if (query.managerId && !managerOptions.some((o) => o.value === query.managerId)) {
    managerOptions.push({ value: query.managerId, label: l.manager });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={e.title}
        description={e.subtitle}
        actions={
          <>
            {can(PERMISSIONS.EMPLOYEES_ANALYTICS_READ) ? (
              <Button asChild variant="outline">
                <Link to="/employees/analytics">
                  <BarChart3 aria-hidden />
                  {e.analyticsLink}
                </Link>
              </Button>
            ) : null}
            {can(PERMISSIONS.EMPLOYEES_MANAGE) ? (
              <Button onClick={() => setCreateOpen(true)} data-testid="employee-create">
                <Plus aria-hidden />
                {e.add}
              </Button>
            ) : null}
          </>
        }
      />
      <section className="surface space-y-3 p-4" aria-label={l.filtersRegion}>
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchInput
            value={query.search ?? ''}
            onChange={(v) => set({ search: v })}
            placeholder={l.search}
            label={l.search}
            className="sm:max-w-none sm:flex-1"
          />
          <Button
            type="button"
            variant="outline"
            className="lg:hidden"
            aria-expanded={expanded}
            aria-controls="employee-filter-fields"
            onClick={() => setExpanded((v) => !v)}
          >
            <SlidersHorizontal aria-hidden />
            {m.common.filters}
            {activeCount ? (
              <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
                {activeCount}
              </span>
            ) : null}
          </Button>
        </div>
        <div
          id="employee-filter-fields"
          className={cn(
            'grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5',
            expanded ? '' : 'max-lg:hidden',
          )}
        >
          <FilterSelect
            label={l.branch}
            className="lg:w-full lg:max-w-none"
            value={query.branchId ?? ALL}
            onChange={(v) => set({ branchId: v })}
            options={[
              { value: ALL, label: l.allBranches },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <FilterSelect
            label={l.department}
            className="lg:w-full lg:max-w-none"
            value={query.departmentId ?? ALL}
            onChange={(v) => set({ departmentId: v })}
            options={[
              allOption,
              ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
          <FilterSelect
            label={l.position}
            className="lg:w-full lg:max-w-none"
            value={query.positionId ?? ALL}
            onChange={(v) => set({ positionId: v })}
            options={[
              allOption,
              ...(positions.data ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          {canRoles ? (
            <FilterSelect
              label={l.role}
              className="lg:w-full lg:max-w-none"
              value={query.roleCode ?? ALL}
              onChange={(v) => set({ roleCode: v })}
              options={[
                allOption,
                ...(roles.data ?? []).map((r) => ({ value: r.code, label: r.name })),
              ]}
            />
          ) : null}
          <FilterSelect
            label={l.manager}
            className="lg:w-full lg:max-w-none"
            value={query.managerId ?? ALL}
            onChange={(v) => set({ managerId: v })}
            options={[allOption, ...managerOptions]}
          />
          <FilterSelect
            label={l.status}
            className="lg:w-full lg:max-w-none"
            value={query.status ?? ALL}
            onChange={(v) => set({ status: v })}
            options={[
              allOption,
              ...EMPLOYEE_STATUSES.map((s) => ({ value: s, label: e.status[s] })),
            ]}
          />
          <FilterSelect
            label={l.workFormat}
            className="lg:w-full lg:max-w-none"
            value={query.workFormat ?? ALL}
            onChange={(v) => set({ workFormat: v })}
            options={[
              allOption,
              ...EMPLOYEE_WORK_FORMATS.map((w) => ({ value: w, label: e.workFormat[w] })),
            ]}
          />
          <FilterSelect
            label={l.schedule}
            className="lg:w-full lg:max-w-none"
            value={query.hasSchedule === undefined ? ALL : String(query.hasSchedule)}
            onChange={(v) => set({ hasSchedule: v })}
            options={[
              allOption,
              { value: 'true', label: l.scheduleYes },
              { value: 'false', label: l.scheduleNo },
            ]}
          />
          {canDocs ? (
            <FilterSelect
              label={l.documents}
              className="lg:w-full lg:max-w-none"
              value={query.documentStatus ?? ALL}
              onChange={(v) => set({ documentStatus: v })}
              options={[
                allOption,
                ...EMPLOYEE_DOCUMENT_STATUSES.map((s) => ({
                  value: s,
                  label: e.documents.status[s],
                })),
              ]}
            />
          ) : null}
          <FilterSelect
            label={l.access}
            className="lg:w-full lg:max-w-none"
            value={query.hasAccess === undefined ? ALL : String(query.hasAccess)}
            onChange={(v) => set({ hasAccess: v })}
            options={[
              allOption,
              { value: 'true', label: l.accessYes },
              { value: 'false', label: l.accessNo },
            ]}
          />
        </div>
        {activeCount > 0 || query.search ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
          >
            {l.reset}
          </Button>
        ) : null}
      </section>
      <DataTable
        columns={columns}
        data={data?.items}
        getRowId={(r) => r.id}
        isLoading={employees.isLoading}
        error={employees.error}
        onRetry={() => void employees.refetch()}
        emptyTitle={l.empty}
        emptyDescription={l.emptyHint}
        caption={e.title}
        footer={
          data ? (
            <Pagination
              page={data.meta.page}
              pageSize={data.meta.pageSize}
              total={data.meta.total}
              onPageChange={(p) => set({ page: String(p) })}
              onPageSizeChange={(s) => set({ pageSize: String(s), page: undefined })}
              entityLabel={e.entity}
            />
          ) : null
        }
      />
      {createOpen ? <EmployeeFormDialog open={createOpen} onOpenChange={setCreateOpen} /> : null}
    </div>
  );
}
