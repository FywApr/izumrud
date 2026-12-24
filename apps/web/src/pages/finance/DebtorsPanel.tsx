import { DateField } from '@/components/common/DateField';
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  PERMISSIONS,
  type ContactType,
  type DebtorRow,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, MessageCircle, Phone } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { AddPaymentDialog } from '@/components/finance/AddPaymentDialog';
import { Field, Money } from '@/components/finance/finance-ui';
import { ruDay, useFinanceMessages } from '@/components/finance/finance-utils';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/shared/auth/auth-context';
import { clientWorkApi } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatMoney } from '@/shared/lib/format';

const digits = (phone: string) => phone.replace(/\D/g, '');

/**
 * Должники (ТЗ 2.2.13–2.2.14): таблица и фильтры в фокусе, три метрики на срез и динамика на конец
 * месяца. Контакты — общий журнал «Работа с семьёй». Звонок/WhatsApp — ссылки устройства (без CRM).
 */
export function DebtorsPanel({ branchId }: { branchId?: string }) {
  const t = useFinanceMessages();
  const [search, setSearch] = useState('');
  const [expelled, setExpelled] = useState(false);
  const [minDays, setMinDays] = useState('');
  const [minDebt, setMinDebt] = useState('');
  const [page, setPage] = useState(1);
  const [contactFor, setContactFor] = useState<DebtorRow | null>(null);
  const [payFor, setPayFor] = useState<DebtorRow | null>(null);
  const q = {
    branchId,
    search,
    includeExpelled: expelled || undefined,
    minDays: minDays ? Number(minDays) : undefined,
    minDebt: minDebt || undefined,
    page,
    pageSize: 25,
  };
  const list = useQuery({
    queryKey: ['finance', 'debtors', q],
    queryFn: () => financeApi.debtors(q),
  });
  const summary = useQuery({
    queryKey: ['finance', 'debtors-summary', branchId],
    queryFn: () => financeApi.debtorSummary({ branchId }),
  });
  const { can } = useAuth();
  const columns = useMemo<DataTableColumn<DebtorRow>[]>(
    () => [
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) => (
          <div className="min-w-40">
            <Link
              to={`/children/${row.original.child.id}?tab=finance`}
              className="font-medium hover:text-primary hover:underline"
            >
              {row.original.child.fullName}
            </Link>
            <span className="mt-0.5 block">
              <StatusBadge
                label={
                  row.original.badge.kind === 'CHRONIC'
                    ? t.debtors.badgeChronic(row.original.badge.months)
                    : t.debtors.badgeNew
                }
                tone={row.original.badge.kind === 'CHRONIC' ? 'danger' : 'warning'}
              />
            </span>
          </div>
        ),
      },
      {
        id: 'parent',
        header: t.debtors.parent,
        cell: ({ row }) => {
          const p = row.original.parent;
          if (!p) return '—';
          return (
            <div className="min-w-36">
              <span className="block">{p.fullName}</span>
              {p.phone ? (
                <span className="mt-1 flex gap-1">
                  <a
                    href={`tel:+${digits(p.phone)}`}
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs hover:bg-muted"
                    aria-label={t.debtors.call}
                  >
                    <Phone className="size-3" aria-hidden />
                    {p.phone}
                  </a>
                  <a
                    href={`https://wa.me/${digits(p.whatsappPhone ?? p.phone)}`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center rounded border px-1.5 py-0.5 text-xs hover:bg-muted"
                    aria-label={t.debtors.whatsapp}
                  >
                    <MessageCircle className="size-3" aria-hidden />
                  </a>
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'branch',
        header: `${t.common.branch} / ${t.debtors.groups}`,
        cell: ({ row }) => (
          <span className="block min-w-28">
            {row.original.branch?.name ?? '—'}
            <span className="block text-[11px] text-muted-foreground">
              {row.original.groups.map((g) => g.name).join(', ')}
            </span>
          </span>
        ),
      },
      {
        id: 'debt',
        header: t.debtors.debt,
        cell: ({ row }) => <Money value={row.original.debt} strong />,
      },
      {
        id: 'days',
        header: t.debtors.days,
        cell: ({ row }) => <span className="tabular-nums">{row.original.daysOverdue}</span>,
      },
      {
        id: 'date',
        header: t.debtors.lastCharge,
        cell: ({ row }) => (
          <span className="tabular-nums">{ruDay(row.original.lastChargeDate)}</span>
        ),
      },
      {
        id: 'responsible',
        header: t.debtors.responsible,
        cell: ({ row }) => row.original.responsible?.fullName ?? '—',
      },
      {
        id: 'contact',
        header: t.debtors.contact,
        cell: ({ row }) =>
          row.original.lastContact ? (
            <span
              className="block max-w-48 truncate text-xs"
              title={row.original.lastContact.result}
            >
              {ruDay(row.original.lastContact.at)} · {row.original.lastContact.result}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'promise',
        header: t.debtors.promise,
        cell: ({ row }) =>
          row.original.promisedPaymentOn ? (
            <span className={row.original.promiseOverdue ? 'text-rose-600' : ''}>
              {ruDay(row.original.promisedPaymentOn)}
              {row.original.promiseOverdue ? ` · ${t.debtors.promiseOverdue}` : ''}
            </span>
          ) : (
            '—'
          ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1.5">
            {can(PERMISSIONS.FINANCE_PAYMENTS_CREATE) ? (
              <Button
                size="sm"
                onClick={() => setPayFor(row.original)}
                aria-label={t.debtors.acceptPaymentFor(row.original.child.fullName)}
              >
                <Banknote className="size-3.5" aria-hidden />
                {t.debtors.acceptPayment}
              </Button>
            ) : null}
            {can(PERMISSIONS.CLIENT_WORK_MANAGE) ? (
              <Button size="sm" variant="outline" onClick={() => setContactFor(row.original)}>
                {t.debtors.log}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [t, can],
  );
  const s = summary.data;
  const max = Math.max(1, ...(s?.dynamics.map((d) => d.total) ?? [1]));
  return (
    <div className="space-y-3 pt-3">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="grid grid-cols-3 gap-2" data-testid="debtors-kpi">
          {[
            [t.debtors.total, s?.total],
            [t.debtors.newCount, s?.newCount],
            [t.debtors.chronic, s?.chronic],
          ].map(([label, value]) => (
            <div key={String(label)} className="surface p-3">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-xl font-semibold tabular-nums">{value ?? '—'}</p>
            </div>
          ))}
          <p className="col-span-3 text-xs text-muted-foreground">
            {t.debtors.amount}: {s ? formatMoney(s.amount) : '—'}
          </p>
        </div>
        <section className="surface p-3" aria-label={t.debtors.dynamics}>
          <h3 className="mb-2 text-sm font-medium">{t.debtors.dynamics}</h3>
          {s && s.dynamics.length ? (
            <ol className="flex h-28 items-end gap-2" data-testid="debtors-chart">
              {s.dynamics.map((d) => (
                <li
                  key={d.month}
                  className="flex min-w-0 flex-1 flex-col items-center gap-1"
                  title={`${d.month}: ${d.total} (новые ${d.newCount}, хронические ${d.chronic})`}
                >
                  <span className="text-[11px] tabular-nums">{d.total}</span>
                  <span
                    className="flex w-full max-w-10 flex-col justify-end overflow-hidden rounded-t"
                    style={{ height: `${(d.total / max) * 64 + 4}px` }}
                  >
                    <span
                      className="bg-rose-500"
                      style={{ height: `${d.total ? (d.chronic / d.total) * 100 : 0}%` }}
                    />
                    <span className="flex-1 bg-amber-400" />
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {d.month.slice(5)}
                    {d.source === 'LIVE' ? '*' : ''}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-muted-foreground">{t.debtors.dynamicsEmpty}</p>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground">
            ■ <span className="text-rose-600">{t.debtors.chronic}</span> ■{' '}
            <span className="text-amber-600">{t.debtors.badgeNew}</span> · * {t.debtors.live}
          </p>
        </section>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder={t.common.search}
          label={t.common.search}
        />
        <div className="space-y-1.5">
          <Label htmlFor="debt-days">{t.debtors.minDays}</Label>
          <Input
            id="debt-days"
            inputMode="numeric"
            value={minDays}
            onChange={(e) => {
              setMinDays(e.target.value.replace(/\D/g, ''));
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="debt-min">{t.debtors.minDebt}</Label>
          <Input
            id="debt-min"
            inputMode="decimal"
            value={minDebt}
            onChange={(e) => {
              setMinDebt(e.target.value.replace(/[^\d.]/g, ''));
              setPage(1);
            }}
          />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Checkbox
            checked={expelled}
            onCheckedChange={(v) => {
              setExpelled(Boolean(v));
              setPage(1);
            }}
          />
          {t.debtors.expelled}
        </label>
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.child.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.debtors.empty}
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
      <AddPaymentDialog
        open={payFor !== null}
        onOpenChange={(o) => !o && setPayFor(null)}
        child={payFor ? { id: payFor.child.id, fullName: payFor.child.fullName } : null}
        {...(payFor ? { presetAmount: payFor.debt } : {})}
      />
      <Dialog open={contactFor !== null} onOpenChange={(o) => !o && setContactFor(null)}>
        <DialogContent>
          {contactFor ? <ContactForm row={contactFor} onDone={() => setContactFor(null)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ContactForm({ row, onDone }: { row: DebtorRow; onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [type, setType] = useState<ContactType>('CALL');
  const [result, setResult] = useState('');
  const [comment, setComment] = useState('');
  const [promised, setPromised] = useState('');
  const save = useMutation({
    mutationFn: () =>
      clientWorkApi.addContact(row.child.id, {
        type,
        contactedAt: new Date().toISOString(),
        result,
        comment: comment || undefined,
        promisedPaymentOn: promised || undefined,
      }),
    onSuccess: () => {
      toast.success(t.debtors.logged);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.debtors.logTitle}</DialogTitle>
        <DialogDescription>
          {row.child.fullName} · {formatMoney(row.debt)}. {t.debtors.logText}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <FieldSelect
          label={t.debtors.type}
          value={type}
          onChange={(v) => setType(v as ContactType)}
          options={CONTACT_TYPES.map((c) => ({ value: c, label: CONTACT_TYPE_LABELS[c] }))}
        />
        <Field id="debt-result" label={`${t.debtors.result} *`}>
          <Input
            id="debt-result"
            value={result}
            maxLength={500}
            onChange={(e) => setResult(e.target.value)}
          />
        </Field>
        <Field id="debt-promise" label={t.debtors.promised}>
          <DateField
            clearable
            id="debt-promise"
            min={today}
            value={promised}
            onChange={setPromised}
          />
        </Field>
        <Field id="debt-comment" label={t.common.comment}>
          <Textarea
            id="debt-comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button disabled={!result.trim() || save.isPending} onClick={() => save.mutate()}>
          {t.common.save}
        </Button>
      </DialogFooter>
    </>
  );
}
