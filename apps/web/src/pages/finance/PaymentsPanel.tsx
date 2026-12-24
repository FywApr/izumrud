import {
  PAYMENT_SOURCE_LABELS,
  PERMISSIONS,
  type PaymentDetail,
  type PaymentView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Field, Money, MoneyInput } from '@/components/finance/finance-ui';
import { isMoney, ruDay, useFinanceMessages } from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useMessages } from '@/shared/i18n';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { saveBlob } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';

const ALL = '__all__';

/** «Все оплаты» (ТЗ 2.2.8, 2.2.11): автор операции, способ из справочника, распределение. */
export function PaymentsPanel({
  from,
  to,
  branchId,
}: {
  from: string;
  to: string;
  branchId?: string;
}) {
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const [search, setSearch] = useState('');
  const [methodId, setMethodId] = useState(ALL);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const methods = useQuery({
    queryKey: ['finance', 'methods'],
    queryFn: () => financeApi.methods(),
  });
  const list = useQuery({
    queryKey: ['finance', 'payments', from, to, branchId, search, methodId, page],
    queryFn: () =>
      financeApi.payments({
        from,
        to,
        branchId,
        search,
        methodId: methodId === ALL ? undefined : methodId,
        page,
        pageSize: 25,
      }),
  });
  const columns = useMemo<DataTableColumn<PaymentView>[]>(
    () => [
      {
        id: 'number',
        header: t.payments.number,
        cell: ({ row }) => (
          <button
            type="button"
            className="font-medium text-primary hover:underline"
            onClick={() => setOpenId(row.original.id)}
          >
            {row.original.number}
          </button>
        ),
      },
      {
        id: 'paidOn',
        header: t.payments.paidOn,
        cell: ({ row }) => <span className="tabular-nums">{ruDay(row.original.paidOn)}</span>,
      },
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) => (
          <Link
            to={`/children/${row.original.child.id}?tab=finance`}
            className="hover:text-primary hover:underline"
          >
            {row.original.child.fullName}
          </Link>
        ),
      },
      { id: 'branch', header: t.common.branch, cell: ({ row }) => row.original.branch.name },
      { id: 'method', header: t.common.method, cell: ({ row }) => row.original.method.name },
      {
        id: 'reference',
        header: sp.payment.reference,
        cell: ({ row }) => (
          <span className="break-all">{row.original.externalReference ?? '—'}</span>
        ),
      },
      {
        id: 'amount',
        header: t.common.amount,
        cell: ({ row }) => <Money value={row.original.amount} strong />,
      },
      {
        id: 'toBalance',
        header: t.payments.toBalance,
        cell: ({ row }) => <Money value={row.original.toBalance} />,
      },
      {
        id: 'source',
        header: t.payments.source,
        cell: ({ row }) => (
          <StatusBadge
            label={PAYMENT_SOURCE_LABELS[row.original.source]}
            tone={row.original.source === 'BANK' ? 'info' : 'neutral'}
          />
        ),
      },
      {
        id: 'author',
        header: t.common.author,
        cell: ({ row }) => row.original.author?.fullName ?? '—',
      },
    ],
    [t, sp],
  );
  return (
    <div className="space-y-3 pt-3">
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
        <FilterSelect
          label={t.common.method}
          value={methodId}
          onChange={(v) => {
            setMethodId(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: t.common.all },
            ...(methods.data ?? []).map((m) => ({ value: m.id, label: m.name })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        {list.data ? (
          <p className="text-sm text-muted-foreground lg:text-right">
            {t.common.total}: <Money value={list.data.totals.amount} strong />
          </p>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.payments.empty}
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
      <PaymentDialog id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function PaymentDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useFinanceMessages();
  const q = useQuery({
    queryKey: ['finance', 'payment', id],
    queryFn: () => financeApi.payment(id!),
    enabled: Boolean(id),
  });
  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {q.data ? `${t.payments.number} ${q.data.number}` : t.common.loading}
          </DialogTitle>
          <DialogDescription>
            {q.data ? `${q.data.child.fullName} · ${q.data.method.name}` : ''}
          </DialogDescription>
        </DialogHeader>
        {q.data ? (
          <PaymentBody key={`${q.data.id}:${q.data.allocations.length}`} p={q.data} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentBody({ p }: { p: PaymentDetail }) {
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const active = p.allocations.filter((a) => !a.revokedAt);
  const [lines, setLines] = useState<Record<string, string>>(() =>
    Object.fromEntries(active.map((a) => [a.chargeId, a.amount])),
  );
  const [reason, setReason] = useState('');
  const account = useQuery({
    queryKey: ['finance', 'account', p.child.id],
    queryFn: () => financeApi.account(p.child.id),
    enabled: editing,
  });
  const candidates = [
    ...active.map((a) => ({ id: a.chargeId, label: `${a.chargeNumber} · ${a.period}` })),
    ...(account.data?.openCharges ?? [])
      .filter((c) => !active.some((a) => a.chargeId === c.id))
      .map((c) => ({ id: c.id, label: `${c.number} · ${c.title} · ${c.period} (${c.remaining})` })),
  ];
  const save = useMutation({
    mutationFn: () =>
      financeApi.reallocate(p.id, {
        reason,
        lines: Object.entries(lines)
          .filter(([, v]) => isMoney(v))
          .map(([chargeId, amount]) => ({ chargeId, amount })),
        expectedVersion: account.data!.version,
      }),
    onSuccess: () => {
      toast.success(t.payments.reallocated);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      setEditing(false);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        <Item label={t.common.amount}>
          <Money value={p.amount} strong />
        </Item>
        <Item label={t.payments.paidOn}>{ruDay(p.paidOn)}</Item>
        <Item label={t.payments.toBalance}>
          <Money value={p.toBalance} />
        </Item>
        <Item label={t.common.author}>{p.author?.fullName ?? '—'}</Item>
        <Item label={t.common.seller}>{p.seller?.fullName ?? '—'}</Item>
        <Item label={t.common.purpose}>{p.purpose ?? '—'}</Item>
        <Item label={sp.payment.reference}>
          <span className="break-all" data-testid="payment-reference">
            {p.externalReference ?? sp.payment.none}
          </span>
        </Item>
      </dl>
      {p.receipt ? (
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            try {
              saveBlob(await financeApi.receipt(p.id), p.receipt!.name);
            } catch (e) {
              toast.error(toApiError(e).message);
            }
          }}
        >
          {t.common.receipt}: {p.receipt.name}
        </Button>
      ) : null}
      <section>
        <h3 className="mb-1.5 font-medium">{t.payments.previewTitle}</h3>
        <ul className="space-y-1" data-testid="payment-allocations">
          {p.allocations.map((a) => (
            <li key={a.id} className={a.revokedAt ? 'text-muted-foreground line-through' : ''}>
              <span className="flex justify-between gap-3">
                <Link to={`/finance/charges/${a.chargeId}`} className="hover:underline">
                  {a.chargeNumber} · {a.period}
                  {a.explicit ? ' · явно' : ''}
                </Link>
                <Money value={a.amount} />
              </span>
              {a.revokedAt ? (
                <span className="block text-xs no-underline">
                  {t.payments.revoked} {formatDateTime(a.revokedAt)} · {a.revokedBy?.fullName} ·{' '}
                  {a.revokeReason}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      {can(PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE) && !editing ? (
        <Button variant="outline" onClick={() => setEditing(true)}>
          {t.payments.reallocate}
        </Button>
      ) : null}
      {editing ? (
        <section className="space-y-2 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">{t.payments.reallocateText}</p>
          {candidates.map((c) => (
            <div key={c.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <div className="w-32">
                <MoneyInput
                  id={`re-${c.id}`}
                  value={lines[c.id] ?? ''}
                  onChange={(v) => setLines((l) => ({ ...l, [c.id]: v }))}
                />
              </div>
            </div>
          ))}
          <Field id="re-reason" label={`${t.common.reason} *`}>
            <Textarea
              id="re-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(false)}>
              {t.common.cancel}
            </Button>
            <Button
              disabled={!reason.trim() || !account.data || save.isPending}
              onClick={() => save.mutate()}
            >
              {t.common.save}
            </Button>
          </DialogFooter>
        </section>
      ) : null}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
