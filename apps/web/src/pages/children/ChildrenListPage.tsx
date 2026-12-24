import {
  PERMISSIONS,
  PAGINATION_DEFAULTS,
  isChildStatus,
  type ChildListItem,
  type Paginated,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CircleAlert,
  Eye,
  FileHeart,
  MoreVertical,
  Pencil,
  PlusCircle,
  ShieldAlert,
  Timer,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { WorkStatusChip } from '@/components/care/WorkStatusChip';
import { ClientsSectionNav } from '@/components/children-parents/ClientsSectionNav';
import { MedicalIndicator } from '@/components/children-parents/MedicalIndicator';
import { parseMedicalFilter } from '@/components/children-parents/child-status';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { DebtorsPanel } from '@/pages/finance/DebtorsPanel';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { KpiCard } from '@/components/common/KpiCard';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { childrenApi, type ChildListQuery } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, initials } from '@/shared/lib/format';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { ChildrenFilters, type ChildrenFilterState } from './ChildrenFilters';

const IIN_PATTERN = /^\d{12}$/;

function intParam(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

type SortKey = 'name' | 'age' | 'status';

/** Заголовок колонки с сортировкой (сортировка выполняется на сервере). */
function SortHeader({
  label,
  active,
  direction,
  onClick,
}: {
  label: string;
  active: boolean;
  direction: 'asc' | 'desc';
  onClick: () => void;
}) {
  const Icon = !active ? ArrowUpDown : direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className="-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={`${label}: сортировка${active ? (direction === 'asc' ? ' по возрастанию' : ' по убыванию') : ''}`}
    >
      {label}
      <Icon className={active ? 'size-3.5 text-primary' : 'size-3.5 opacity-50'} aria-hidden />
    </button>
  );
}

/** Реестр детей (ТЗ 2.1.1): серверные поиск, фильтры, сортировка и пагинация; состояние — в URL. */
/**
 * Адаптивность таблицы: колонки будущих модулей (группа, тренер, абонемент) сейчас пусты —
 * показываем их только на широких экранах, а действия закрепляем справа, когда таблица
 * прокручивается горизонтально.
 */
const CHILD_COLUMN_CLASSES: Partial<Record<string, string>> = {
  group: 'hidden 2xl:table-cell',
  coach: 'hidden 2xl:table-cell',
  services: 'hidden 2xl:table-cell',
  actions:
    'max-xl:[tbody_&]:sticky max-xl:[tbody_&]:right-0 max-xl:[tbody_&]:bg-card max-xl:[tbody_&]:shadow-[-10px_0_10px_-10px_rgb(0_0_0/0.15)]',
};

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
  /** Переход из аналитики клиентской работы: дети ответственного администратора (ТЗ 2.4.3). */
  const responsibleAdminId = params.get('responsibleAdminId') || undefined;
  /** У1: «Мои группы» — только дети моих тренеров (закрепления отдела учёта). */
  const mineGroups = params.get('mine') === '1';
  const medicalParam = params.get('medical');
  const sortParam = params.get('sortBy');

  const filters: ChildrenFilterState = {
    search: params.get('q') ?? '',
    status: statusParam && isChildStatus(statusParam) ? statusParam : undefined,
    branchId: params.get('branchId') ?? undefined,
    ageFrom: intParam(params.get('ageFrom')),
    ageTo: intParam(params.get('ageTo')),
    medical: parseMedicalFilter(medicalParam),
    trial:
      params.get('trial') === 'UPCOMING' ||
      params.get('trial') === 'ANY' ||
      params.get('trial') === 'NOT_BOOKED'
        ? (params.get('trial') as 'UPCOMING' | 'ANY' | 'NOT_BOOKED')
        : undefined,
    debt: params.get('debt') === 'WITH_DEBT' ? 'WITH_DEBT' : undefined,
    workStatusId: params.get('workStatus') ?? undefined,
    sortBy:
      sortParam === 'birthDate' ||
      sortParam === 'createdAt' ||
      sortParam === 'code' ||
      sortParam === 'status'
        ? sortParam
        : 'name',
    sortOrder: params.get('sortOrder') === 'desc' ? 'desc' : 'asc',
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
    if ('trial' in patch) next.trial = patch.trial;
    if ('debt' in patch) next.debt = patch.debt;
    if ('workStatusId' in patch) next.workStatus = patch.workStatusId;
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

  // Сортировка по возрасту = сортировка по дате рождения в обратном направлении.
  const activeSort: SortKey | null =
    filters.sortBy === 'name'
      ? 'name'
      : filters.sortBy === 'birthDate'
        ? 'age'
        : filters.sortBy === 'status'
          ? 'status'
          : null;
  const sortDirection = (key: SortKey): 'asc' | 'desc' =>
    key === 'age' ? (filters.sortOrder === 'asc' ? 'desc' : 'asc') : filters.sortOrder;
  const toggleSort = (key: SortKey) => {
    const nextDirection = activeSort === key && sortDirection(key) === 'asc' ? 'desc' : 'asc';
    const sortBy = key === 'age' ? 'birthDate' : key;
    const sortOrder = key === 'age' ? (nextDirection === 'asc' ? 'desc' : 'asc') : nextDirection;
    update({
      sortBy: sortBy === 'name' ? undefined : sortBy,
      sortOrder: sortOrder === 'asc' ? undefined : sortOrder,
      page: undefined,
    });
  };

  const list = useQuery<Paginated<ChildListItem>, ApiError>({
    queryKey: ['children', 'list', { ...filters, responsibleAdminId, mineGroups, page, pageSize }],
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
        trial: filters.trial === 'NOT_BOOKED' ? undefined : filters.trial,
        trialWithoutBooking: filters.trial === 'NOT_BOOKED' ? true : undefined,
        debt: filters.debt,
        workStatusId: filters.workStatusId,
        responsibleAdminId,
        mine: mineGroups || undefined,
        sortBy: filters.sortBy,
        sortOrder: filters.sortOrder,
      }),
    placeholderData: keepPreviousData,
    enabled: tab === 'all' && iinTerm === null,
  });

  const iinSearch = useQuery<ChildListItem[], ApiError>({
    queryKey: ['children', 'iin-search', iinTerm],
    queryFn: () => childrenApi.searchByIin(iinTerm ?? ''),
    enabled: tab === 'all' && canIinSearch && iinTerm !== null,
  });

  // KPI — только реальные количества из API (pageSize=1, используется meta.total) в пределах области доступа.
  const kpiCount = (query: Partial<ChildListQuery>) => ({
    queryKey: ['children', 'kpi', { branchId: filters.branchId, ...query }],
    queryFn: async () =>
      (await childrenApi.list({ page: 1, pageSize: 1, branchId: filters.branchId, ...query })).meta
        .total,
    staleTime: 30_000,
  });
  const totalKpi = useQuery(kpiCount({}));
  const trialKpi = useQuery(kpiCount({ status: 'TRIAL' }));
  const debtKpi = useQuery({
    ...kpiCount({ debt: 'WITH_DEBT' }),
    enabled: can(PERMISSIONS.FINANCE_READ),
  });
  const medicalKpi = useQuery(kpiCount({ medical: 'HAS_CLEARANCE' }));

  const canUpdate = can(PERMISSIONS.CHILDREN_UPDATE);

  const columns = useMemo<DataTableColumn<ChildListItem>[]>(
    () => [
      {
        id: 'name',
        header: () => (
          <SortHeader
            label={l.columns.name}
            active={activeSort === 'name'}
            direction={sortDirection('name')}
            onClick={() => toggleSort('name')}
          />
        ),
        cell: ({ row }) => (
          <div className="flex min-w-48 items-center gap-2">
            <Avatar className="size-9 shrink-0">
              <AvatarFallback className="bg-accent text-xs font-semibold text-accent-foreground">
                {initials(row.original.fullName)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <Link
                to={`/children/${row.original.id}`}
                className="font-semibold text-foreground hover:text-primary hover:underline"
              >
                {row.original.fullName}
              </Link>
              <span className="block font-mono text-[11px] text-muted-foreground">
                {row.original.code}
              </span>
            </div>
          </div>
        ),
      },
      {
        id: 'age',
        header: () => (
          <SortHeader
            label={l.columns.age}
            active={activeSort === 'age'}
            direction={sortDirection('age')}
            onClick={() => toggleSort('age')}
          />
        ),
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
        header: () => (
          <SortHeader
            label={l.columns.status}
            active={activeSort === 'status'}
            direction={sortDirection('status')}
            onClick={() => toggleSort('status')}
          />
        ),
        cell: ({ row }) => <ChildStatusBadge status={row.original.status} />,
      },
      {
        id: 'parent',
        header: l.columns.parent,
        cell: ({ row }) => {
          const parent = row.original.primaryParent;
          if (!parent) return <span className="text-muted-foreground">—</span>;
          return (
            <div className="max-w-36 min-w-28 leading-tight">
              <Link
                to={`/parents/${parent.parentId}`}
                className="block truncate hover:text-primary hover:underline"
                title={parent.fullName}
              >
                {parent.fullName}
              </Link>
              <span className="block text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {parent.contacts ? parent.contacts.phone : l.contactsHidden}
              </span>
            </div>
          );
        },
      },
      {
        id: 'branch',
        header: l.columns.branch,
        cell: ({ row }) => (
          <span className="block max-w-40 text-foreground/80">
            {row.original.branches.map((b) => b.name.replace(/-/g, '\u2011')).join(', ') || '—'}
          </span>
        ),
      },
      {
        id: 'group',
        header: l.columns.group,
        cell: ({ row }) => (
          <IntegrationValue
            compact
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
            compact
            value={row.original.integrations.coaches}
            render={(c) => c.map((x) => x.fullName).join(', ') || '—'}
          />
        ),
      },
      {
        id: 'services',
        header: l.columns.services,
        cell: ({ row }) => (
          <IntegrationValue
            compact
            value={row.original.integrations.services}
            render={(s) => s.length}
          />
        ),
      },
      {
        id: 'debt',
        header: l.columns.debt,
        cell: ({ row }) => (
          <IntegrationValue
            compact
            value={row.original.integrations.finance}
            render={(fin) => fin.debt}
          />
        ),
      },
      {
        id: 'workStatus',
        header: l.columns.workStatus,
        cell: ({ row }) =>
          row.original.workStatus ? (
            <WorkStatusChip status={row.original.workStatus} />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'medical',
        header: l.columns.medical,
        cell: ({ row }) => <MedicalIndicator medical={row.original.medical} />,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{l.columns.actions}</span>,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-0.5">
            <Button
              asChild
              variant="ghost"
              size="icon-sm"
              aria-label={`${l.open}: ${row.original.fullName}`}
            >
              <Link to={`/children/${row.original.id}`}>
                <Eye aria-hidden />
              </Link>
            </Button>
            {canUpdate && row.original.status !== 'ARCHIVED' ? (
              <Button
                asChild
                variant="ghost"
                size="icon-sm"
                aria-label={`${l.edit}: ${row.original.fullName}`}
              >
                <Link to={`/children/${row.original.id}?edit=1`}>
                  <Pencil aria-hidden />
                </Link>
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${l.more}: ${row.original.fullName}`}
                >
                  <MoreVertical aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to={`/children/${row.original.id}?tab=parents`}>
                    {m.cp.detail.tabs.parents}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to={`/children/${row.original.id}?tab=documents`}>
                    {m.cp.detail.tabs.documents}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to={`/children/${row.original.id}?tab=comments`}>
                    {m.cp.detail.tabs.comments}
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- сортировка зависит от URL-параметров
    [l, m, canUpdate, filters.sortBy, filters.sortOrder],
  );

  const showIinResults = iinTerm !== null;
  const addButton = can(PERMISSIONS.CHILDREN_CREATE) ? (
    <Button asChild className="h-12 rounded-xl px-5">
      <Link to="/children/new">
        <PlusCircle aria-hidden />
        {l.add}
      </Link>
    </Button>
  ) : null;

  return (
    <div className="space-y-5">
      <PageHeader title={l.title} description={l.description} actions={<ClientsSectionNav />} />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          title={l.kpi.total}
          value={totalKpi.data}
          loading={totalKpi.isLoading}
          icon={Users}
          tone="emerald"
          hint={l.kpi.totalHint}
        />
        <KpiCard
          title={l.kpi.trial}
          value={trialKpi.data}
          loading={trialKpi.isLoading}
          icon={Timer}
          tone="amber"
          hint={l.kpi.trialHint}
        />
        <KpiCard
          title={l.kpi.medical}
          value={medicalKpi.data}
          loading={medicalKpi.isLoading}
          icon={FileHeart}
          tone="teal"
          hint={l.kpi.medicalHint}
        />
        <KpiCard
          title={l.kpi.debt}
          value={
            can(PERMISSIONS.FINANCE_READ) ? (
              debtKpi.data
            ) : (
              <span className="text-lg font-semibold text-muted-foreground">
                {m.cp.notConnected.noData}
              </span>
            )
          }
          loading={debtKpi.isLoading && can(PERMISSIONS.FINANCE_READ)}
          icon={CircleAlert}
          tone="rose"
          hint={l.kpi.debtHint}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onValueChange={(value) =>
            update({ tab: value === 'debtors' ? 'debtors' : undefined, page: undefined })
          }
        >
          <TabsList
            variant="line"
            className="h-10 border-b border-border/70 [&>button]:px-3 [&>button]:text-[15px]"
          >
            <TabsTrigger value="all" className="data-active:text-primary after:!bg-primary">
              {l.tabAll}
            </TabsTrigger>
            <TabsTrigger value="debtors" className="data-active:text-primary after:!bg-primary">
              {l.tabDebtors}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {tab === 'debtors' ? null : addButton}
      </div>

      {tab === 'debtors' ? (
        // ТЗ 2.1.1, 2.2.13 «Должники»: реальные начисления и оплаты модуля «Финансы».
        can(PERMISSIONS.FINANCE_READ) ? (
          <DebtorsPanel />
        ) : (
          <p className="text-sm text-muted-foreground">{m.fin.common.noAccess}</p>
        )
      ) : (
        <>
          <MyGroupsToggle
            value={mineGroups}
            onChange={(v) => update({ mine: v ? '1' : undefined, page: undefined })}
          />
          <ChildrenFilters
            value={{ ...filters, search: iinTerm ?? filters.search }}
            onChange={onFilterChange}
            onReset={() => {
              setIinTerm(null);
              setParams(new URLSearchParams());
            }}
          />
          {responsibleAdminId && !showIinResults ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
              <span>{m.cp.filters.responsibleAdmin}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => update({ responsibleAdminId: undefined, page: undefined })}
              >
                <X aria-hidden />
                {m.cp.filters.responsibleAdminRemove}
              </Button>
            </div>
          ) : null}
          {showIinResults ? (
            canIinSearch ? (
              <div className="space-y-2">
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ShieldAlert className="size-4" aria-hidden /> {l.iinSearch}
                </p>
                <DataTable
                  columns={columns}
                  columnClassName={CHILD_COLUMN_CLASSES}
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
            <DataTable
              columns={columns}
              columnClassName={CHILD_COLUMN_CLASSES}
              data={list.data?.items}
              getRowId={(row) => row.id}
              isLoading={list.isLoading}
              error={list.error}
              onRetry={() => void list.refetch()}
              emptyTitle={l.empty}
              emptyDescription={l.emptyText}
              caption={l.title}
              footer={
                list.data && list.data.meta.total > 0 ? (
                  <Pagination
                    page={page}
                    pageSize={pageSize}
                    total={list.data.meta.total}
                    entityLabel={l.entityGenitive}
                    onPageChange={(next) => update({ page: next })}
                    onPageSizeChange={(size) => update({ pageSize: size, page: undefined })}
                  />
                ) : undefined
              }
            />
          )}
        </>
      )}
    </div>
  );
}
