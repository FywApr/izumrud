import {
  FRANCHISE_LEGAL_FORM_LABELS,
  FRANCHISE_STATUS_LABELS,
  FRANCHISE_STATUSES,
  type FranchiseProfileView,
  type FranchiseStatus,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { FranchiseStatusBadge } from '@/components/franchise/FranchiseBits';
import { franchiseKeys } from '@/components/franchise/franchise-queries';
import { Button } from '@/components/ui/button';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

const ALL = '__all__';

export interface ListFilters {
  search: string;
  status: string;
  page: number;
  pageSize: number;
  set: (patch: Record<string, string | undefined>) => void;
}

/** Реестр франчайзи: фильтр по статусу, поиск, серверная пагинация. Область данных проверяет сервер. */
export function OrganizationsTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().fr;
  const l = m.org;
  const { search, status, page, pageSize, set } = filters;
  const query = useQuery({
    queryKey: [...franchiseKeys.organizations, { search, status, page, pageSize }],
    queryFn: () =>
      franchiseApi.listOrganizations({
        search: search || undefined,
        status: (status || undefined) as FranchiseStatus | undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<FranchiseProfileView>[]>(
    () => [
      {
        id: 'name',
        header: l.columns.name,
        cell: ({ row }) => (
          <div className="min-w-40">
            <Link
              to={`/franchise/${row.original.organizationId}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {row.original.organizationName}
            </Link>
            <span className="block text-[11px] text-muted-foreground">
              {row.original.legalName}
            </span>
          </div>
        ),
      },
      {
        id: 'legal',
        header: l.columns.legal,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {FRANCHISE_LEGAL_FORM_LABELS[row.original.legalForm]} · {row.original.bin}
          </span>
        ),
      },
      { id: 'city', header: l.columns.city, cell: ({ row }) => row.original.city ?? '—' },
      {
        id: 'branches',
        header: l.columns.branches,
        cell: ({ row }) => <span className="tabular-nums">{row.original.branchesCount}</span>,
      },
      {
        id: 'halls',
        header: l.columns.halls,
        cell: ({ row }) => <span className="tabular-nums">{row.original.hallsCount}</span>,
      },
      {
        id: 'package',
        header: l.columns.package,
        cell: ({ row }) =>
          row.original.currentPackage ? (
            <span>
              {row.original.currentPackage.packageVersion.packageName}
              <span className="text-muted-foreground">
                {' '}
                v{row.original.currentPackage.packageVersion.version}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{l.noPackage}</span>
          ),
      },
      {
        id: 'contract',
        header: l.columns.contract,
        cell: ({ row }) =>
          row.original.contractNumber || row.original.contractDate ? (
            <span className="whitespace-nowrap">
              {row.original.contractNumber ? `№ ${row.original.contractNumber}` : ''}
              {row.original.contractDate ? ` ${formatDate(row.original.contractDate)}` : ''}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'status',
        header: l.columns.status,
        cell: ({ row }) => <FranchiseStatusBadge status={row.original.status} />,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{l.columns.actions}</span>,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link
              to={`/franchise/${row.original.organizationId}`}
              aria-label={`${l.openCard}: ${row.original.organizationName}`}
            >
              <Eye aria-hidden />
            </Link>
          </Button>
        ),
      },
    ],
    [l],
  );

  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={m.common.status}>
        <SearchInput
          value={search}
          onChange={(v) => set({ search: v })}
          placeholder={m.common.searchShort}
          label={m.common.search}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect
            label={m.common.status}
            value={status || ALL}
            onChange={(v) => set({ status: v })}
            options={[
              { value: ALL, label: m.common.all },
              ...FRANCHISE_STATUSES.map((s) => ({ value: s, label: FRANCHISE_STATUS_LABELS[s] })),
            ]}
          />
        </div>
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.organizationId}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={l.empty}
        emptyDescription={l.emptyHint}
        caption={m.tabs.organizations}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => set({ page: String(p) })}
              onPageSizeChange={(s) => set({ pageSize: String(s), page: undefined })}
              entityLabel={m.common.entityOrganizations}
            />
          ) : null
        }
      />
    </div>
  );
}
