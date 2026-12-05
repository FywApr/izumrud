import {
  CHILD_STATUS_LABELS,
  OBLIGATION_STATUSES,
  type AccountListItem,
  type ChildStatus,
  type ObligationRow,
  type ObligationStatus,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
import { OBLIGATION_TONE, ruDay, useFinanceMessages } from '@/components/finance/finance-utils';
import { Checkbox } from '@/components/ui/checkbox';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { formatMoney } from '@/shared/lib/format';

const ALL = '__all__';
const statusLabel = (s: string) => CHILD_STATUS_LABELS[s as ChildStatus] ?? s;

/** Лицевые счета (ТЗ 2.2.11): единый баланс ребёнка; отдельной вкладки «Переплаты» нет. */
export function AccountsPanel({ branchId }: { branchId?: string }) {
  const t = useFinanceMessages();
  const [search, setSearch] = useState('');
  const [nonZero, setNonZero] = useState(true);
  const [page, setPage] = useState(1);
  const q = { branchId, search, nonZero, page, pageSize: 25 };
  const list = useQuery({
    queryKey: ['finance', 'accounts', q],
    queryFn: () => financeApi.accounts(q),
  });
  const columns = useMemo<DataTableColumn<AccountListItem>[]>(
    () => [
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) => (
          <Link
            to={`/children/${row.original.child.id}?tab=finance`}
            className="font-medium hover:text-primary hover:underline"
          >
            {row.original.child.fullName}
            <span className="block text-[11px] font-normal text-muted-foreground">
              {row.original.child.code} · {statusLabel(row.original.child.status)}
            </span>
          </Link>
        ),
      },
      {
        id: 'branch',
        header: t.common.branch,
        cell: ({ row }) => row.original.branch?.name ?? '—',
      },
      {
        id: 'balance',
        header: t.accounts.balance,
        cell: ({ row }) => <Money value={row.original.balance} strong />,
      },
      {
        id: 'reserved',
        header: t.accounts.reserved,
        cell: ({ row }) => <Money value={row.original.reserved} />,
      },
      {
        id: 'available',
        header: t.accounts.available,
        cell: ({ row }) => <Money value={row.original.available} />,
      },
      {
        id: 'debt',
        header: t.accounts.debt,
        cell: ({ row }) => <Money value={row.original.debt} />,
      },
    ],
    [t],
  );
  return (
    <div className="space-y-3 pt-3">
      <p className="text-sm text-muted-foreground">{t.accounts.single}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={t.common.search}
          label={t.common.search}
        />
        <label className="flex h-9 items-center gap-2 text-sm">
          <Checkbox
            checked={nonZero}
            onCheckedChange={(v) => {
              setNonZero(Boolean(v));
              setPage(1);
            }}
          />
          {t.accounts.nonZero}
        </label>
        {list.data ? (
          <p className="text-sm text-muted-foreground lg:text-right">
            {t.accounts.balance}: <Money value={list.data.totals.balance} strong /> ·{' '}
            {t.accounts.reserved}: <Money value={list.data.totals.reserved} />
          </p>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.child.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.accounts.empty}
        footer={
          list.data && list.data.total > list.data.pageSize ? (
            <Pagination
              page={page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              onPageChange={setPage}
            />
          ) : undefined
        }
      />
    </div>
  );
}

/** «Обязательства перед клиентами» (ТЗ 2.2.12): отчисленные с положительным остатком. */
export function ObligationsPanel({ branchId }: { branchId?: string }) {
  const t = useFinanceMessages();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const q = { branchId, search, status: status === ALL ? undefined : (status as ObligationStatus) };
  const list = useQuery({
    queryKey: ['finance', 'obligations', q],
    queryFn: () => financeApi.obligations(q),
  });
  const columns = useMemo<DataTableColumn<ObligationRow>[]>(
    () => [
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) => (
          <Link
            to={`/children/${row.original.child.id}?tab=finance`}
            className="font-medium hover:text-primary hover:underline"
          >
            {row.original.child.fullName}
            <span className="block text-[11px] font-normal text-muted-foreground">
              {statusLabel(row.original.child.status)}
            </span>
          </Link>
        ),
      },
      {
        id: 'branch',
        header: t.common.branch,
        cell: ({ row }) => row.original.branch?.name ?? '—',
      },
      {
        id: 'expelled',
        header: t.obligations.expelledOn,
        cell: ({ row }) => ruDay(row.original.expelledOn),
      },
      {
        id: 'balance',
        header: t.accounts.balance,
        cell: ({ row }) => <Money value={row.original.balance} strong />,
      },
      {
        id: 'reserved',
        header: t.accounts.reserved,
        cell: ({ row }) => <Money value={row.original.reserved} />,
      },
      {
        id: 'refunded',
        header: t.accounts.refunded,
        cell: ({ row }) => <Money value={row.original.refunded} />,
      },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => (
          <StatusBadge
            label={t.obligationStatus[row.original.status]}
            tone={OBLIGATION_TONE[row.original.status]}
          />
        ),
      },
    ],
    [t],
  );
  return (
    <div className="space-y-3 pt-3">
      <p className="text-sm text-muted-foreground">{t.obligations.text}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t.common.search}
          label={t.common.search}
        />
        <FilterSelect
          label={t.common.status}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: t.common.all },
            ...OBLIGATION_STATUSES.map((s) => ({ value: s, label: t.obligationStatus[s] })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        {list.data ? (
          <p className="text-sm text-muted-foreground lg:text-right">
            {t.obligations.total(formatMoney(list.data.total))}
          </p>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.child.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.obligations.empty}
      />
    </div>
  );
}
