import {
  PERMISSIONS,
  PAGINATION_DEFAULTS,
  isChildStatus,
  type ChildListItem,
  type Paginated,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus, ShieldAlert } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { ClientsSectionNav } from '@/components/children-parents/ClientsSectionNav';
import { IntegrationValue, NotConnectedPanel } from '@/components/children-parents/NotConnected';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { childrenApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { ChildrenFilters, type ChildrenFilterState } from './ChildrenFilters';

const IIN_PATTERN = /^\d{12}$/;

function intParam(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** Реестр детей (ТЗ 2.1.1): серверные поиск, фильтры, сортировка и пагинация; состояние — в URL. */
export function ChildrenListPage() {
  const m = useMessages();
  const l = m.cp.list;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  /** ИИН, введённый в поиск, хранится только в памяти компонента (не в URL и не в Web Storage). */
  const [iinTerm, setIinTerm] = useState<string | null>(null);
  const tab = params.get('tab') === 'debtors' ? 'debtors' : 'all';
  const page = Math.max(1, intParam(params.get('page')) ?? 1);
  const pageSize = Math.min(
    intParam(params.get('pageSize')) ?? PAGINATION_DEFAULTS.pageSize,
    PAGINATION_DEFAULTS.maxPageSize,
  );
  const statusParam = params.get('status');
  const medicalParam = params.get('medical');
  const sortParam = params.get('sortBy');

  const filters: ChildrenFilterState = {
    search: params.get('q') ?? '',
    status: statusParam && isChildStatus(statusParam) ? statusParam : undefined,
    branchId: params.get('branchId') ?? undefined,
    ageFrom: intParam(params.get('ageFrom')),
    ageTo: intParam(params.get('ageTo')),
    medical:
      medicalParam === 'VALID' || medicalParam === 'EXPIRED' || medicalParam === 'MISSING'
        ? medicalParam
        : undefined,
    sortBy:
      sortParam === 'birthDate' || sortParam === 'createdAt' || sortParam === 'code'
        ? sortParam
        : 'name',
  };

  const update = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '') next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      });
    },
    [setParams],
  );

  // ИИН никогда не записывается в URL и не уходит GET-параметром: поиск по нему — отдельный POST.
  const canIinSearch = can(PERMISSIONS.CHILDREN_IIN_SEARCH);

  const onFilterChange = (patch: Partial<ChildrenFilterState>) => {
    const next: Record<string, string | number | undefined> = { page: undefined };
    if ('search' in patch) next.q = patch.search;
    if ('status' in patch) next.status = patch.status;
    if ('branchId' in patch) next.branchId = patch.branchId;
    if ('ageFrom' in patch) next.ageFrom = patch.ageFrom;
    if ('ageTo' in patch) next.ageTo = patch.ageTo;
    if ('medical' in patch) next.medical = patch.medical;
    if ('sortBy' in patch) next.sortBy = patch.sortBy === 'name' ? undefined : patch.sortBy;
    if ('search' in patch) {
      if (patch.search && IIN_PATTERN.test(patch.search)) {
        setIinTerm(patch.search);
        next.q = undefined;
      } else {
        setIinTerm(null);
      }
    }
    update(next);
  };

  const list = useQuery<Paginated<ChildListItem>, ApiError>({
    queryKey: ['children', 'list', { ...filters, page, pageSize }],
    queryFn: () =>
      childrenApi.list({
        page,
        pageSize,
        search: filters.search || undefined,
        status: filters.status,
        branchId: filters.branchId,
        ageFrom: filters.ageFrom,
        ageTo: filters.ageTo,
        medical: filters.medical,
        sortBy: filters.sortBy,
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'all' && iinTerm === null,
  });

  const iinSearch = useQuery<ChildListItem[], ApiError>({
    queryKey: ['children', 'iin-search', iinTerm],
    queryFn: () => childrenApi.searchByIin(iinTerm ?? ''),
    enabled: tab === 'all' && canIinSearch && iinTerm !== null,
  });

  const columns = useMemo<DataTableColumn<ChildListItem>[]>(
    () => [
      {
        id: 'code',
        header: l.columns.code,
        cell: ({ row }) => (
          <span className="font-mono text-xs whitespace-nowrap">{row.original.code}</span>
        ),
      },
      {
        id: 'name',
        header: l.columns.name,
        cell: ({ row }) => (
          <Link
            to={`/children/${row.original.id}`}
            className="font-medium text-foreground hover:text-primary hover:underline"
          >
            {row.original.fullName}
          </Link>
        ),
      },
      {
        id: 'age',
        header: l.columns.age,
        cell: ({ row }) => (
          <span
            className="whitespace-nowrap tabular-nums"
            title={formatDate(row.original.birthDate, { timeZone: 'UTC' })}
          >
            {m.cp.detail.years(row.original.age)}
          </span>
        ),
      },
      {
        id: 'status',
        header: l.columns.status,
        cell: ({ row }) => <ChildStatusBadge status={row.original.status} />,
      },
      {
        id: 'parent',
        header: l.columns.parent,
        cell: ({ row }) =>
          row.original.primaryParent ? (
            <Link
              to={`/parents/${row.original.primaryParent.parentId}`}
              className="hover:text-primary hover:underline"
            >
              {row.original.primaryParent.fullName}
            </Link>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'parentPhone',
        header: l.columns.parentPhone,
        cell: ({ row }) => {
          const parent = row.original.primaryParent;
          if (!parent) return <span className="text-muted-foreground">—</span>;
          if (!parent.contacts)
            return <span className="text-xs text-muted-foreground">{l.contactsHidden}</span>;
          return <span className="whitespace-nowrap tabular-nums">{parent.contacts.phone}</span>;
        },
      },
      {
        id: 'branch',
        header: l.columns.branch,
        cell: ({ row }) => row.original.branches.map((b) => b.name).join(', ') || '—',
      },
      {
        id: 'group',
        header: l.columns.group,
        cell: ({ row }) => (
          <IntegrationValue
            value={row.original.integrations.groups}
            render={(g) => g.map((x) => x.name).join(', ') || '—'}
          />
        ),
      },
      {
        id: 'coach',
        header: l.columns.coach,
        cell: ({ row }) => (
          <IntegrationValue
            value={row.original.integrations.coaches}
            render={(c) => c.map((x) => x.fullName).join(', ') || '—'}
          />
        ),
      },
      {
        id: 'services',
        header: l.columns.services,
        cell: ({ row }) => (
          <IntegrationValue value={row.original.integrations.services} render={(s) => s.length} />
        ),
      },
      {
        id: 'medical',
        header: l.columns.medical,
        cell: ({ row }) => {
          const medical = row.original.medical;
          const tone =
            medical.status === 'VALID'
              ? 'success'
              : medical.status === 'EXPIRED'
                ? 'danger'
                : 'neutral';
          return (
            <StatusBadge
              tone={tone}
              label={
                medical.status === 'VALID' && medical.validUntil
                  ? `${m.cp.medical.until} ${formatDate(medical.validUntil, { timeZone: 'UTC' })}`
                  : m.cp.medical[medical.status]
              }
            />
          );
        },
      },
      {
        id: 'debt',
        header: l.columns.debt,
        cell: ({ row }) => (
          <IntegrationValue value={row.original.integrations.finance} render={(fin) => fin.debt} />
        ),
      },
      {
        id: 'actions',
        header: l.columns.actions,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link to={`/children/${row.original.id}`}>{l.open}</Link>
          </Button>
        ),
      },
    ],
    [l, m],
  );

  const showIinResults = iinTerm !== null;

  return (
    <div className="space-y-5">
      <ClientsSectionNav />
      <PageHeader
        title={l.title}
        description={l.description}
        actions={
          can(PERMISSIONS.CHILDREN_CREATE) ? (
            <Button asChild>
              <Link to="/children/new">
                <Plus aria-hidden />
                {l.add}
              </Link>
            </Button>
          ) : null
        }
      />

      <Tabs
        value={tab}
        onValueChange={(value) =>
          update({ tab: value === 'debtors' ? 'debtors' : undefined, page: undefined })
        }
      >
        <TabsList>
          <TabsTrigger value="all">{l.tabAll}</TabsTrigger>
          <TabsTrigger value="debtors">{l.tabDebtors}</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'debtors' ? (
        // ТЗ 2.1.1 «Должники»: без финансового модуля список не формируется (никаких предполагаемых долгов).
        <NotConnectedPanel module="finance" text={m.cp.notConnected.debtorsText} />
      ) : (
        <>
          <ChildrenFilters
            value={{ ...filters, search: iinTerm ?? filters.search }}
            onChange={onFilterChange}
            onReset={() => {
              setIinTerm(null);
              setParams(new URLSearchParams());
            }}
          />
          {showIinResults ? (
            canIinSearch ? (
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ShieldAlert className="size-4" aria-hidden /> {l.iinSearch}
                </p>
                <DataTable
                  columns={columns}
                  data={iinSearch.data}
                  getRowId={(row) => row.id}
                  isLoading={iinSearch.isLoading}
                  error={iinSearch.error}
                  emptyTitle={l.empty}
                  caption={l.title}
                />
              </div>
            ) : (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                {m.cp.create.iinNoPermission}
              </p>
            )
          ) : (
            <>
              <DataTable
                columns={columns}
                data={list.data?.items}
                getRowId={(row) => row.id}
                isLoading={list.isLoading}
                error={list.error}
                onRetry={() => void list.refetch()}
                emptyTitle={l.empty}
                emptyDescription={l.emptyText}
                caption={l.title}
              />
              {list.data && list.data.meta.total > 0 ? (
                <Pagination
                  page={page}
                  pageSize={pageSize}
                  total={list.data.meta.total}
                  onPageChange={(next) => update({ page: next })}
                  onPageSizeChange={(size) => update({ pageSize: size, page: undefined })}
                />
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}
