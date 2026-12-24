import {
  AWAITING_STATUSES,
  AWAITING_STATUS_LABELS,
  PERMISSIONS,
  type AwaitingPaymentRow,
  type AwaitingStatus,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Banknote, Settings2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { awaitingTone } from '@/components/finance/accept-payment';
import { AddPaymentDialog } from '@/components/finance/AddPaymentDialog';
import { Money } from '@/components/finance/finance-ui';
import { ruDay } from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';

const ALL = '__all__';
const PAGE_SIZE = 25;

/**
 * «Ожидают оплаты» (Ф4): услуги и пробные, по которым первое начисление не оплачено или оплачено
 * частично. Фильтр «Мои клиенты» хранится в URL (?mine=1) — на него ведёт уведомление продавцу.
 * Оплата из строки открывает ту же форму оплаты с начислениями строки и остатком.
 */
export function AwaitingPanel({ branchId }: { branchId?: string }) {
  const m = useMessages().sp;
  const a = m.awaiting;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const mine = params.get('mine') === '1';
  const [status, setStatus] = useState<string>(ALL);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [payFor, setPayFor] = useState<AwaitingPaymentRow | null>(null);
  const statusFilter = status === ALL ? undefined : (status as AwaitingStatus);
  const list = useQuery({
    queryKey: ['finance', 'awaiting', { branchId, mine, status: statusFilter, search, page }],
    queryFn: () =>
      financeApi.awaiting({
        branchId,
        mine: mine || undefined,
        status: statusFilter,
        search: search.trim() || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
  });
  const setMine = (v: boolean) => {
    const next = new URLSearchParams(params);
    if (v) next.set('mine', '1');
    else next.delete('mine');
    setParams(next, { replace: true });
    setPage(1);
  };
  const canPay = can(PERMISSIONS.FINANCE_PAYMENTS_CREATE);
  const columns = useMemo<DataTableColumn<AwaitingPaymentRow>[]>(
    () => [
      {
        id: 'child',
        header: a.child,
        cell: ({ row }) => (
          <Link
            to={`/children/${row.original.child.id}?tab=${row.original.kind === 'SERVICE' ? 'services' : 'finance'}`}
            className="font-medium hover:text-primary hover:underline"
          >
            {row.original.child.fullName}
          </Link>
        ),
      },
      {
        id: 'service',
        header: a.service,
        cell: ({ row }) =>
          row.original.service ? (
            <span className="block min-w-32">
              <Link to={`/services/${row.original.service.id}`} className="hover:underline">
                {row.original.service.tariff}
              </Link>
              <span className="block text-xs text-muted-foreground">
                {ruDay(row.original.service.startDate)}
              </span>
            </span>
          ) : (
            <span className="block min-w-32">
              {a.trialKind}
              <span className="block text-xs text-muted-foreground">
                {ruDay(row.original.trial?.date)}
              </span>
            </span>
          ),
      },
      {
        id: 'amount',
        header: a.amountDue,
        cell: ({ row }) => <Money value={row.original.amountDue} strong />,
      },
      {
        id: 'status',
        header: a.status,
        cell: ({ row }) => (
          <StatusBadge
            label={AWAITING_STATUS_LABELS[row.original.status]}
            tone={awaitingTone(row.original.status)}
          />
        ),
      },
      { id: 'branch', header: a.branch, cell: ({ row }) => row.original.branch.name },
      {
        id: 'responsible',
        header: a.responsible,
        cell: ({ row }) => row.original.responsible?.fullName ?? '—',
      },
      {
        id: 'since',
        header: a.since,
        cell: ({ row }) => <span className="tabular-nums">{ruDay(row.original.since)}</span>,
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          canPay ? (
            <Button
              size="sm"
              onClick={() => setPayFor(row.original)}
              aria-label={m.badge.payAria(row.original.child.fullName)}
              data-testid="awaiting-pay"
            >
              <Banknote className="size-3.5" aria-hidden />
              {m.badge.pay}
            </Button>
          ) : null,
      },
    ],
    [a, m, canPay],
  );
  const totals = list.data?.totals;
  return (
    <div className="space-y-3 pt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">{a.text}</p>
        {can(PERMISSIONS.FINANCE_REPORTS_READ) ? (
          <Button variant="outline" size="sm" asChild>
            <Link
              to="/finance?tab=reconciliation#sales-settings"
              data-testid="awaiting-settings-link"
            >
              <Settings2 aria-hidden />
              {a.settingsLink}
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={a.search}
          label={a.search}
        />
        <FilterSelect
          label={a.status}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: a.allStatuses },
            ...AWAITING_STATUSES.map((s) => ({ value: s, label: AWAITING_STATUS_LABELS[s] })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        <label className="flex h-12 items-center gap-2 text-sm">
          <Checkbox
            checked={mine}
            onCheckedChange={(v) => setMine(v === true)}
            data-testid="awaiting-mine"
          />
          {a.mine}
        </label>
        <p className="text-sm text-muted-foreground lg:text-right" data-testid="awaiting-totals">
          {totals ? a.totals(totals.rows, formatMoney(totals.amountDue)) : null}
        </p>
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.rowId}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={mine ? a.emptyMine : a.empty}
        caption={a.tab}
        footer={
          list.data && list.data.meta.total > list.data.meta.pageSize ? (
            <Pagination
              page={page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              onPageChange={setPage}
            />
          ) : undefined
        }
      />
      {payFor ? (
        <AddPaymentDialog
          open
          onOpenChange={(o) => !o && setPayFor(null)}
          child={{ id: payFor.child.id, fullName: payFor.child.fullName }}
          presetAmount={payFor.amountDue}
          presetChargeIds={payFor.chargeIds}
        />
      ) : null}
    </div>
  );
}
