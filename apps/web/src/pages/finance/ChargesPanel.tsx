import { MonthField } from '@/components/common/MonthField';
import {
  CHARGE_STATUSES,
  CHARGE_STATUS_LABELS,
  TARIFF_CATEGORIES,
  TARIFF_CATEGORY_LABELS,
  type ChargeListItem,
  type ChargeStatus,
  type TariffCategory,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { ChargeStatusBadge, Money } from '@/components/finance/finance-ui';
import { ruDay, useFinanceMessages } from '@/components/finance/finance-utils';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { useMessages } from '@/shared/i18n';

const ALL = '__all__';

/** Реестр начислений (ТЗ 2.2.6): статусы выводятся из операций, строка открывает карточку. */
export function ChargesPanel({ branchId, childId }: { branchId?: string; childId?: string }) {
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [period, setPeriod] = useState('');
  const [page, setPage] = useState(1);
  const q = {
    branchId,
    childId,
    search,
    status: status === ALL ? undefined : (status as ChargeStatus),
    category: category === ALL ? undefined : (category as TariffCategory),
    period: period || undefined,
    page,
    pageSize: 25,
  };
  const list = useQuery({
    queryKey: ['finance', 'charges', q],
    queryFn: () => financeApi.charges(q),
  });
  const columns = useMemo<DataTableColumn<ChargeListItem>[]>(
    () => [
      {
        id: 'number',
        header: t.charges.number,
        cell: ({ row }) => (
          <Link
            to={`/finance/charges/${row.original.id}`}
            className="font-medium text-primary hover:underline"
          >
            {row.original.number}
          </Link>
        ),
      },
      ...(childId
        ? []
        : [
            {
              id: 'child',
              header: t.common.child,
              cell: ({ row }: { row: { original: ChargeListItem } }) => (
                <Link
                  to={`/children/${row.original.child.id}?tab=finance`}
                  className="hover:text-primary hover:underline"
                >
                  {row.original.child.fullName}
                </Link>
              ),
            } as DataTableColumn<ChargeListItem>,
          ]),
      { id: 'branch', header: t.common.branch, cell: ({ row }) => row.original.branch.name },
      {
        id: 'service',
        header: t.charges.service,
        cell: ({ row }) => (
          <span className="block min-w-32">
            {row.original.kind === 'TRIAL' || row.original.service.id === null
              ? t.charges.trialService
              : row.original.tariff.name}
            <span className="block text-[11px] text-muted-foreground">
              {row.original.service.id === null
                ? row.original.tariff.name
                : TARIFF_CATEGORY_LABELS[row.original.service.category]}
            </span>
          </span>
        ),
      },
      {
        id: 'period',
        header: t.charges.period,
        cell: ({ row }) => <span className="tabular-nums">{row.original.period}</span>,
      },
      {
        id: 'amount',
        header: t.charges.amount,
        cell: ({ row }) =>
          Number(row.original.voucherFundingAmount ?? 0) > 0 ? (
            <span className="block text-right" data-testid="charge-components">
              <span className="block text-xs text-muted-foreground">
                {sp.charge.parent}: <Money value={row.original.amount} />
              </span>
              <span className="block text-xs text-muted-foreground">
                {sp.charge.voucher}: <Money value={row.original.voucherFundingAmount} />
              </span>
            </span>
          ) : (
            <Money value={row.original.amount} />
          ),
      },
      {
        id: 'net',
        header: t.charges.net,
        cell: ({ row }) => <Money value={row.original.net} strong />,
      },
      {
        id: 'paid',
        header: t.charges.paid,
        cell: ({ row }) => <Money value={row.original.paid} />,
      },
      {
        id: 'remaining',
        header: t.charges.remaining,
        cell: ({ row }) => <Money value={row.original.remaining} />,
      },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => <ChargeStatusBadge status={row.original.status} />,
      },
      {
        id: 'date',
        header: t.charges.accrualDate,
        cell: ({ row }) => <span className="tabular-nums">{ruDay(row.original.accrualDate)}</span>,
      },
    ],
    [t, sp, childId],
  );
  return (
    <div className="space-y-3 pt-3">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] items-end gap-3">
        {childId ? null : (
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder={t.common.search}
            label={t.common.search}
          />
        )}
        <FilterSelect
          label={t.common.status}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: t.common.all },
            ...CHARGE_STATUSES.map((s) => ({ value: s, label: CHARGE_STATUS_LABELS[s] })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        <FilterSelect
          label={t.charges.service}
          value={category}
          onChange={(v) => {
            setCategory(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: t.common.all },
            ...TARIFF_CATEGORIES.map((c) => ({ value: c, label: TARIFF_CATEGORY_LABELS[c] })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        <div className="space-y-1.5">
          <Label htmlFor="charge-period">{t.charges.period}</Label>
          <MonthField
            size="lg"
            id="charge-period"
            label={t.charges.period}
            value={period}
            onChange={(v) => {
              setPeriod(v);
              setPage(1);
            }}
          />
        </div>
      </div>
      {list.data && list.data.total ? (
        <p className="text-sm text-muted-foreground">
          {t.charges.amount}: <Money value={list.data.totals.amount} /> · {t.charges.net}:{' '}
          <Money value={list.data.totals.net} /> · {t.charges.paid}:{' '}
          <Money value={list.data.totals.paid} /> · {t.charges.remaining}:{' '}
          <Money value={list.data.totals.remaining} strong />
        </p>
      ) : null}
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.charges.empty}
        emptyDescription={t.charges.emptyText}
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
