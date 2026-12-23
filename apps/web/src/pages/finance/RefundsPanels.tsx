import { FileInput } from '@/components/common/FileInput';
import { DateField } from '@/components/common/DateField';
import {
  BANK_OPERATION_STATUSES,
  BANK_OPERATION_STATUS_LABELS,
  MATCH_BASIS_LABELS,
  PERMISSIONS,
  REFUND_BASES,
  REFUND_BASIS_LABELS,
  REFUND_STATUSES,
  REFUND_STATUS_LABELS,
  type BankIntegrationStatus,
  type BankOperationStatus,
  type BankOperationView,
  type RefundBasis,
  type RefundStatus,
  type RefundView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ChildPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Field, Money, MoneyInput } from '@/components/finance/finance-ui';
import {
  REFUND_TONE,
  isMoney,
  ruDay,
  useFinanceBranches,
  useFinanceMessages,
} from '@/components/finance/finance-utils';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatDateTime, formatMoney } from '@/shared/lib/format';

const ALL = '__all__';

/** Реестр возвратов (ТЗ 2.2.18): резерв суммы, выполнение — после подтверждения выплаты. */
export function RefundsPanel({
  branchId,
  childId,
  child,
}: {
  branchId?: string;
  childId?: string;
  child?: { id: string; fullName: string };
}) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [status, setStatus] = useState(ALL);
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<{ refund: RefundView; kind: 'complete' | 'cancel' } | null>(
    null,
  );
  const q = { branchId, childId, status: status === ALL ? undefined : (status as RefundStatus) };
  const list = useQuery({
    queryKey: ['finance', 'refunds', q],
    queryFn: () => financeApi.refunds(q),
  });
  const manage = can(PERMISSIONS.FINANCE_REFUNDS_MANAGE);
  const columns = useMemo<DataTableColumn<RefundView>[]>(
    () => [
      {
        id: 'number',
        header: '№',
        cell: ({ row }) => <span className="font-medium">{row.original.number}</span>,
      },
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) =>
          row.original.child ? (
            <Link to={`/children/${row.original.child.id}?tab=finance`} className="hover:underline">
              {row.original.child.fullName}
            </Link>
          ) : (
            t.tabs.unmatched
          ),
      },
      {
        id: 'amount',
        header: t.common.amount,
        cell: ({ row }) => <Money value={row.original.amount} strong />,
      },
      {
        id: 'basis',
        header: t.refunds.basis,
        cell: ({ row }) => (
          <span className="block max-w-56">
            {REFUND_BASIS_LABELS[row.original.basis]}
            <span
              className="block truncate text-[11px] text-muted-foreground"
              title={row.original.reason}
            >
              {row.original.reason}
            </span>
          </span>
        ),
      },
      {
        id: 'source',
        header: t.refunds.source,
        cell: ({ row }) =>
          row.original.source.type === 'CHARGE' ? (
            <Link to={`/finance/charges/${row.original.source.id}`} className="hover:underline">
              {row.original.source.number}
            </Link>
          ) : (
            (row.original.source.number ?? '—')
          ),
      },
      {
        id: 'date',
        header: t.refunds.requested,
        cell: ({ row }) =>
          `${formatDateTime(row.original.requestedAt)} · ${row.original.requestedBy?.fullName ?? ''}`,
      },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => (
          <span className="block">
            <StatusBadge
              label={REFUND_STATUS_LABELS[row.original.status]}
              tone={REFUND_TONE[row.original.status]}
            />
            {row.original.completionNote ? (
              <span className="block text-[11px] text-muted-foreground">
                {row.original.completionNote}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          manage && row.original.status === 'PENDING' ? (
            <span className="flex gap-1">
              <Button
                size="sm"
                onClick={() => setAction({ refund: row.original, kind: 'complete' })}
              >
                {t.refunds.complete}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setAction({ refund: row.original, kind: 'cancel' })}
              >
                {t.common.cancel}
              </Button>
            </span>
          ) : null,
      },
    ],
    [t, manage],
  );
  return (
    <div className="space-y-3 pt-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterSelect
          label={t.common.status}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: t.common.all },
            ...REFUND_STATUSES.map((s) => ({ value: s, label: REFUND_STATUS_LABELS[s] })),
          ]}
        />
        {manage ? <Button onClick={() => setAdding(true)}>{t.refunds.add}</Button> : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.refunds.empty}
      />
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {adding ? <RefundForm child={child ?? null} onDone={() => setAdding(false)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={action !== null} onOpenChange={(o) => !o && setAction(null)}>
        <DialogContent>
          {action ? (
            <RefundAction
              key={action.refund.id + action.kind}
              {...action}
              onDone={() => setAction(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Окно возврата с предзаполнением из запроса отдела учёта (taskId закрывает запрос). */
export function RefundDialog({
  open,
  onOpenChange,
  child,
  preset,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  child: { id: string; fullName: string };
  preset?: { amount?: string; taskId?: string };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] min-w-0 overflow-y-auto">
        {open ? (
          <RefundForm child={child} preset={preset} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RefundForm({
  child,
  preset,
  onDone,
}: {
  child: { id: string; fullName: string } | null;
  preset?: { amount?: string; taskId?: string };
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [requestKey] = useState(newRequestKey);
  const [picked, setPicked] = useState<PickedEntity | null>(
    child ? { id: child.id, label: child.fullName } : null,
  );
  const [amount, setAmount] = useState(preset?.amount ?? '');
  const [basis, setBasis] = useState<RefundBasis>('EXPULSION');
  const [reason, setReason] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const childId = picked?.id;
  const account = useQuery({
    queryKey: ['finance', 'account', childId],
    queryFn: () => financeApi.account(childId!),
    enabled: Boolean(childId),
  });
  const payments = useQuery({
    queryKey: ['finance', 'payments', 'child', childId],
    queryFn: () => financeApi.payments({ childId, pageSize: 100 }),
    enabled: Boolean(childId),
  });
  const save = useMutation({
    mutationFn: () =>
      financeApi.createRefund(
        {
          childId: childId!,
          amount,
          basis,
          reason,
          sourcePaymentId: paymentId,
          requestKey,
          ...(preset?.taskId ? { taskId: preset.taskId } : {}),
        },
        file,
      ),
    onSuccess: () => {
      toast.success(t.refunds.created);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.refunds.add}</DialogTitle>
        <DialogDescription>{t.refunds.dialogText}</DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-3">
        {child ? (
          <p className="text-sm">{child.fullName}</p>
        ) : (
          <Field label={t.common.child}>
            <ChildPicker value={picked} onChange={setPicked} />
          </Field>
        )}
        {account.data ? (
          <p className="text-xs text-muted-foreground">
            {t.accounts.balance}: {formatMoney(account.data.balance)} · {t.accounts.available}:{' '}
            {formatMoney(account.data.available)}
          </p>
        ) : null}
        <FieldSelect
          label={`${t.refunds.sourcePayment} *`}
          value={paymentId}
          onChange={setPaymentId}
          options={(payments.data?.items ?? []).map((p) => ({
            value: p.id,
            label: `${p.number} · ${ruDay(p.paidOn)} · ${formatMoney(p.amount)}`,
          }))}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="rf-amount" label={`${t.common.amount}, ₸`}>
            <MoneyInput id="rf-amount" value={amount} onChange={setAmount} />
          </Field>
          <FieldSelect
            label={t.refunds.basis}
            value={basis}
            onChange={(v) => setBasis(v as RefundBasis)}
            options={REFUND_BASES.map((b) => ({ value: b, label: REFUND_BASIS_LABELS[b] }))}
          />
        </div>
        <Field id="rf-reason" label={`${t.common.reason} *`}>
          <Textarea
            id="rf-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Field id="rf-file" label={t.refunds.application}>
          <FileInput
            id="rf-file"
            value={file}
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!childId || !paymentId || !isMoney(amount) || !reason.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {t.common.save}
        </Button>
      </DialogFooter>
    </>
  );
}

function RefundAction({
  refund,
  kind,
  onDone,
}: {
  refund: RefundView;
  kind: 'complete' | 'cancel';
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: () =>
      kind === 'complete'
        ? financeApi.completeRefund(refund.id, text)
        : financeApi.cancelRefund(refund.id, text),
    onSuccess: () => {
      toast.success(kind === 'complete' ? t.refunds.done : t.common.save);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {kind === 'complete' ? t.refunds.completeTitle : t.refunds.cancel}
        </DialogTitle>
        <DialogDescription>
          {refund.number} · {formatMoney(refund.amount)}.{' '}
          {kind === 'complete' ? t.refunds.completeText : ''}
        </DialogDescription>
      </DialogHeader>
      <Field id="rf-note" label={`${kind === 'complete' ? t.refunds.note : t.common.reason} *`}>
        <Textarea id="rf-note" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.close}
        </Button>
        <Button disabled={!text.trim() || save.isPending} onClick={() => save.mutate()}>
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Нераспознанные оплаты (ТЗ 2.2.21): общая очередь, ручная привязка, возврат, история. */
export function UnmatchedPanel({ bank }: { bank: BankIntegrationStatus | null }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [status, setStatus] = useState<string>('UNMATCHED');
  const [linkFor, setLinkFor] = useState<BankOperationView | null>(null);
  const [refundFor, setRefundFor] = useState<BankOperationView | null>(null);
  const [registering, setRegistering] = useState(false);
  const list = useQuery({
    queryKey: ['finance', 'bank', status],
    queryFn: () =>
      financeApi.bankOperations({
        status: status === ALL ? undefined : (status as BankOperationStatus),
      }),
  });
  const matcher = can(PERMISSIONS.FINANCE_BANK_MATCH);
  const columns = useMemo<DataTableColumn<BankOperationView>[]>(
    () => [
      {
        id: 'date',
        header: t.common.date,
        cell: ({ row }) => (
          <span className="tabular-nums">{ruDay(row.original.operationDate)}</span>
        ),
      },
      {
        id: 'amount',
        header: t.common.amount,
        cell: ({ row }) => <Money value={row.original.amount} strong />,
      },
      {
        id: 'source',
        header: t.unmatched.sourceLabel,
        cell: ({ row }) => (
          <span className="block">
            {row.original.source}
            {row.original.isTest ? (
              <StatusBadge label={t.unmatched.test} tone="neutral" className="ml-1" />
            ) : null}
            <span
              className="block max-w-40 truncate text-[11px] text-muted-foreground"
              title={row.original.externalId}
            >
              {row.original.externalId}
            </span>
          </span>
        ),
      },
      {
        id: 'purpose',
        header: t.common.purpose,
        cell: ({ row }) => (
          <span className="block max-w-64 break-words text-xs">
            {row.original.purpose ?? '—'}
            {row.original.payerName ? (
              <span className="block text-muted-foreground">
                {t.unmatched.payer}: {row.original.payerName}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'child',
        header: t.common.child,
        cell: ({ row }) =>
          row.original.child ? (
            <span className="block">
              <Link
                to={`/children/${row.original.child.id}?tab=finance`}
                className="hover:underline"
              >
                {row.original.child.fullName}
              </Link>
              <span className="block text-[11px] text-muted-foreground">
                {row.original.matchBasis ? MATCH_BASIS_LABELS[row.original.matchBasis] : ''}{' '}
                {row.original.matchNote ? `· ${row.original.matchNote}` : ''}
              </span>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              {row.original.events.at(-1)?.comment ?? '—'}
            </span>
          ),
      },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => (
          <StatusBadge
            label={BANK_OPERATION_STATUS_LABELS[row.original.status]}
            tone={
              row.original.status === 'MATCHED'
                ? 'success'
                : row.original.status === 'REFUNDED'
                  ? 'neutral'
                  : 'warning'
            }
          />
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          matcher && row.original.status === 'UNMATCHED' ? (
            <span className="flex gap-1">
              <Button size="sm" onClick={() => setLinkFor(row.original)}>
                {t.unmatched.link}
              </Button>
              {can(PERMISSIONS.FINANCE_REFUNDS_MANAGE) ? (
                <Button size="sm" variant="outline" onClick={() => setRefundFor(row.original)}>
                  {t.unmatched.refund}
                </Button>
              ) : null}
            </span>
          ) : null,
      },
    ],
    [t, matcher, can],
  );
  return (
    <div className="space-y-3 pt-3">
      {bank ? (
        <section
          className="surface flex flex-wrap items-center gap-2 p-3 text-sm"
          data-testid="bank-status"
        >
          <span className="font-medium">{t.bank.title}:</span>
          {bank.adapters.map((a) => (
            <StatusBadge
              key={a.code}
              label={`${a.name}: ${a.status === 'CONNECTED' ? t.bank.connected : t.bank.awaiting}`}
              tone={a.status === 'CONNECTED' ? 'success' : 'neutral'}
            />
          ))}
          <span className="basis-full text-xs text-muted-foreground">{bank.message}</span>
        </section>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterSelect
          label={t.common.status}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: t.common.all },
            ...BANK_OPERATION_STATUSES.map((s) => ({
              value: s,
              label: BANK_OPERATION_STATUS_LABELS[s],
            })),
          ]}
        />
        {matcher ? (
          <Button variant="outline" onClick={() => setRegistering(true)}>
            {t.unmatched.register}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.unmatched.empty}
      />
      <Dialog open={linkFor !== null} onOpenChange={(o) => !o && setLinkFor(null)}>
        <DialogContent>
          {linkFor ? <LinkForm op={linkFor} onDone={() => setLinkFor(null)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={refundFor !== null} onOpenChange={(o) => !o && setRefundFor(null)}>
        <DialogContent>
          {refundFor ? <OpRefundForm op={refundFor} onDone={() => setRefundFor(null)} /> : null}
        </DialogContent>
      </Dialog>
      <Dialog open={registering} onOpenChange={setRegistering}>
        <DialogContent>
          {registering ? <RegisterForm onDone={() => setRegistering(false)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LinkForm({ op, onDone }: { op: BankOperationView; onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<PickedEntity | null>(
    op.suggestedChild ? { id: op.suggestedChild.id, label: op.suggestedChild.fullName } : null,
  );
  const [comment, setComment] = useState('');
  const save = useMutation({
    mutationFn: () => financeApi.linkOperation(op.id, { childId: picked!.id, comment }),
    onSuccess: () => {
      toast.success(t.unmatched.linked);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.unmatched.linkTitle}</DialogTitle>
        <DialogDescription>
          {formatMoney(op.amount)} · {ruDay(op.operationDate)}. {t.unmatched.linkText}
        </DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-3">
        <Field label={t.common.child}>
          <ChildPicker value={picked} onChange={setPicked} />
        </Field>
        <Field id="link-comment" label={`${t.unmatched.basis} *`}>
          <Textarea
            id="link-comment"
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
        <Button
          disabled={!picked || !comment.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

function OpRefundForm({ op, onDone }: { op: BankOperationView; onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => financeApi.refundOperation(op.id, reason),
    onSuccess: () => {
      toast.success(t.refunds.created);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.unmatched.refund}</DialogTitle>
        <DialogDescription>
          {formatMoney(op.amount)}. {t.unmatched.refundText}
        </DialogDescription>
      </DialogHeader>
      <Field id="op-reason" label={`${t.common.reason} *`}>
        <Textarea
          id="op-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

function RegisterForm({ onDone }: { onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const { orgs } = useFinanceBranches(PERMISSIONS.FINANCE_BANK_MATCH);
  const [organizationId, setOrganizationId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [methodId, setMethodId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [payer, setPayer] = useState('');
  const org = organizationId || orgs[0]?.id || '';
  // Способы оплаты — только выбранной организации.
  const methods = useQuery({
    queryKey: ['finance', 'methods', org],
    queryFn: () => financeApi.methods(org),
    enabled: Boolean(org),
  });
  const save = useMutation({
    mutationFn: () =>
      financeApi.registerOperation({
        organizationId: org,
        amount,
        operationDate: date,
        methodId,
        purpose,
        payerName: payer || undefined,
      }),
    onSuccess: () => {
      toast.success(t.methods.saved);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.unmatched.register}</DialogTitle>
        <DialogDescription>{t.unmatched.registerText}</DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-3">
        {orgs.length > 1 ? (
          <FieldSelect
            label={t.reconciliation.organization}
            value={org}
            onChange={(v) => {
              setOrganizationId(v);
              setMethodId('');
            }}
            options={orgs.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="reg-amount" label={`${t.common.amount}, ₸`}>
            <MoneyInput id="reg-amount" value={amount} onChange={setAmount} />
          </Field>
          <Field id="reg-date" label={t.common.date}>
            <DateField id="reg-date" max={today} value={date} onChange={setDate} />
          </Field>
        </div>
        <FieldSelect
          label={t.common.method}
          value={methodId}
          onChange={setMethodId}
          options={(methods.data ?? [])
            .filter((m) => m.status === 'ACTIVE')
            .map((m) => ({ value: m.id, label: m.name }))}
        />
        <Field id="reg-purpose" label={`${t.common.purpose} *`}>
          <Input id="reg-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </Field>
        <Field id="reg-payer" label={t.unmatched.payer}>
          <Input id="reg-payer" value={payer} onChange={(e) => setPayer(e.target.value)} />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={
            !org ||
            !date ||
            date > today ||
            !isMoney(amount) ||
            !methodId ||
            !purpose.trim() ||
            save.isPending
          }
          onClick={() => save.mutate()}
        >
          {t.common.save}
        </Button>
      </DialogFooter>
    </>
  );
}
