import {
  FRANCHISE_REGISTRATION_STATUS_LABELS,
  FRANCHISE_REGISTRATION_STATUSES,
  PERMISSIONS,
  type FranchiseRegistrationStatus,
  type FranchiseRegistrationView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Eye, Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { RegistrationStatusBadge } from '@/components/franchise/FranchiseBits';
import { franchiseKeys } from '@/components/franchise/franchise-queries';
import { Button } from '@/components/ui/button';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import type { ListFilters } from './OrganizationsTab';

const ALL = '__all__';

/** Заявки на подключение франчайзи (ТЗ 2.5.9): статусы Черновик → Отправлена → На проверке → Подтверждена/Отклонена. */
export function ApplicationsTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().fr;
  const l = m.app;
  const { can } = useAuth();
  const { search, status, page, pageSize, set } = filters;
  const query = useQuery({
    queryKey: [...franchiseKeys.applications, { search, status, page, pageSize }],
    queryFn: () =>
      franchiseApi.listApplications({
        search: search || undefined,
        status: (status || undefined) as FranchiseRegistrationStatus | undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<FranchiseRegistrationView>[]>(
    () => [
      {
        id: 'company',
        header: l.columns.company,
        cell: ({ row }) => (
          <Link
            to={`/franchise/applications/${row.original.id}`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {row.original.company.legalName ?? l.untitled}
          </Link>
        ),
      },
      { id: 'bin', header: l.columns.bin, cell: ({ row }) => row.original.company.bin ?? '—' },
      { id: 'city', header: l.columns.city, cell: ({ row }) => row.original.company.city ?? '—' },
      {
        id: 'documents',
        header: l.columns.documents,
        cell: ({ row }) => <span className="tabular-nums">{row.original.documentsCount}</span>,
      },
      {
        id: 'status',
        header: l.columns.status,
        cell: ({ row }) => <RegistrationStatusBadge status={row.original.status} />,
      },
      {
        id: 'updated',
        header: l.columns.updated,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.updatedAt)}</span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{l.columns.actions}</span>,
        cell: ({ row }) => (
          <Button asChild variant="ghost" size="sm">
            <Link
              to={`/franchise/applications/${row.original.id}`}
              aria-label={`${l.open}: ${row.original.company.legalName ?? l.untitled}`}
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput
            className="flex-1"
            value={search}
            onChange={(v) => set({ search: v })}
            placeholder={m.common.searchShort}
            label={m.common.search}
          />
          {can(PERMISSIONS.FRANCHISE_REGISTRATIONS_MANAGE) ? (
            <Button asChild data-testid="application-create">
              <Link to="/franchise/applications/new">
                <Plus aria-hidden />
                {l.create}
              </Link>
            </Button>
          ) : null}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect
            label={m.common.status}
            value={status || ALL}
            onChange={(v) => set({ status: v })}
            options={[
              { value: ALL, label: m.common.all },
              ...FRANCHISE_REGISTRATION_STATUSES.map((s) => ({
                value: s,
                label: FRANCHISE_REGISTRATION_STATUS_LABELS[s],
              })),
            ]}
          />
        </div>
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={l.empty}
        emptyDescription={l.emptyHint}
        caption={m.tabs.applications}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => set({ page: String(p) })}
              onPageSizeChange={(s) => set({ pageSize: String(s), page: undefined })}
              entityLabel={m.common.entityApplications}
            />
          ) : null
        }
      />
    </div>
  );
}
