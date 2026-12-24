import {
  PERMISSIONS,
  RECALC_KINDS,
  RECALC_KIND_LABELS,
  RECALC_STATUSES,
  RECALC_STATUS_LABELS,
  type RecalcKind,
  type RecalcStatus,
  type RecalcView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { Field, Money, MoneyInput } from '@/components/finance/finance-ui';
import {
  RECALC_TONE,
  isMoney,
  ruDay,
  useFinanceMessages,
} from '@/components/finance/finance-utils';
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
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';

const ALL = '__all__';

/** Перерасчёты (ТЗ 2.2.15–2.2.17, 2.1.13): заявления, предупреждения, решение согласующего. */
export function RecalcsPanel({ childId }: { branchId?: string; childId?: string }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [kind, setKind] = useState(ALL);
  const [status, setStatus] = useState<string>(childId ? ALL : 'PENDING');
  const [deciding, setDeciding] = useState<RecalcView | null>(null);
  const [mine, setMine] = useState(false);
  const q = {
    mine: mine || undefined,
    childId,
    kind: kind === ALL ? undefined : (kind as RecalcKind),
    status: status === ALL ? undefined : (status as RecalcStatus),
  };
  const list = useQuery({
    queryKey: ['finance', 'recalcs', q],
    queryFn: () => financeApi.recalcs(q),
  });
  const approver = can(PERMISSIONS.FINANCE_RECALC_APPROVE);
  const columns = useMemo<DataTableColumn<RecalcView>[]>(
    () => [
      {
        id: 'number',
        header: '№',
        cell: ({ row }) => (
          <span className="block font-medium">
            {row.original.number}
            <span className="block text-[11px] font-normal text-muted-foreground">
              {RECALC_KIND_LABELS[row.original.kind]}
            </span>
          </span>
        ),
      },
      ...(childId
        ? []
        : [
            {
              id: 'child',
              header: t.common.child,
              cell: ({ row }: { row: { original: RecalcView } }) => (
                <Link
                  to={`/children/${row.original.child.id}?tab=finance`}
                  className="hover:underline"
                >
                  {row.original.child.fullName}
                </Link>
              ),
            } as DataTableColumn<RecalcView>,
          ]),
      {
        id: 'service',
        header: t.recalcs.service,
        cell: ({ row }) => row.original.service.tariffName,
      },
      {
        id: 'period',
        header: t.recalcs.period,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {ruDay(row.original.periodFrom)} — {ruDay(row.original.periodTo)} ({row.original.days})
          </span>
        ),
      },
      {
        id: 'amounts',
        header: t.common.amount,
        cell: ({ row }) => (
          <span className="block text-xs">
            {row.original.requestedAmount ? (
              <span className="block">
                {t.recalcs.requested}: <Money value={row.original.requestedAmount} />
              </span>
            ) : null}
            {row.original.estimate ? (
              <span className="block text-muted-foreground" title={row.original.estimate.note}>
                {t.recalcs.estimate}: <Money value={row.original.estimate.amount} />
              </span>
            ) : null}
            {row.original.approvedAmount ? (
              <span className="block font-medium">
                {t.recalcs.approved}: <Money value={row.original.approvedAmount} />
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'warnings',
        header: '',
        cell: ({ row }) =>
          row.original.warnings.messages.length || row.original.ruleNotice ? (
            <ul className="max-w-72 space-y-0.5 text-[11px] text-amber-700">
              {row.original.warnings.messages.map((m) => (
                <li key={m}>{m}</li>
              ))}
              {row.original.ruleNotice ? (
                <li className="text-muted-foreground">{row.original.ruleNotice}</li>
              ) : null}
            </ul>
          ) : null,
      },
      {
        id: 'status',
        header: t.common.status,
        cell: ({ row }) => (
          <span className="block">
            <StatusBadge
              label={RECALC_STATUS_LABELS[row.original.status]}
              tone={RECALC_TONE[row.original.status]}
            />
            {row.original.taskId ? (
              <Link
                to={`/tasks/${row.original.taskId}`}
                className="block text-[11px] hover:underline"
              >
                {row.original.taskNumber}
              </Link>
            ) : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) =>
          approver && row.original.status === 'PENDING' ? (
            <Button size="sm" onClick={() => setDeciding(row.original)}>
              {t.recalcs.approve}
            </Button>
          ) : null,
      },
    ],
    [t, approver, childId],
  );
  return (
    <div className="space-y-3 pt-3">
      {childId ? null : <MyGroupsToggle value={mine} onChange={setMine} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <FilterSelect
          className="lg:w-full lg:max-w-none"
          label={t.recalcs.kind}
          value={kind}
          onChange={setKind}
          options={[
            { value: ALL, label: t.common.all },
            ...RECALC_KINDS.map((k) => ({ value: k, label: RECALC_KIND_LABELS[k] })),
          ]}
        />
        <FilterSelect
          className="lg:w-full lg:max-w-none"
          label={t.common.status}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: t.common.all },
            ...RECALC_STATUSES.map((s) => ({ value: s, label: RECALC_STATUS_LABELS[s] })),
          ]}
        />
      </div>
      <DataTable
        columns={columns}
        data={list.data}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.recalcs.empty}
      />
      <Dialog open={deciding !== null} onOpenChange={(o) => !o && setDeciding(null)}>
        <DialogContent>
          {deciding ? <DecisionForm r={deciding} onDone={() => setDeciding(null)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DecisionForm({ r, onDone }: { r: RecalcView; onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [amount, setAmount] = useState(r.requestedAmount ?? '');
  const [comment, setComment] = useState('');
  const decide = useMutation({
    mutationFn: (decision: 'APPROVE' | 'REJECT') =>
      financeApi.decideRecalc(r.id, {
        decision,
        amount: r.kind === 'TRANSFER' ? undefined : amount,
        comment,
      }),
    onSuccess: () => {
      toast.success(t.recalcs.decided);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t.recalcs.decideTitle}</DialogTitle>
        <DialogDescription>
          {r.number} · {r.child.fullName} · {RECALC_KIND_LABELS[r.kind]}. {t.recalcs.decideText}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        {r.charge ? (
          <p>
            {r.charge.number} · {r.charge.period} · итог <Money value={r.charge.net} />
          </p>
        ) : (
          <p className="text-amber-700">Начисление за период ещё не сформировано</p>
        )}
        {r.ruleNotice ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
            {r.ruleNotice}
          </p>
        ) : null}
        {r.estimate ? (
          <p className="text-xs text-muted-foreground">
            {r.estimate.note}: <Money value={r.estimate.amount} />
          </p>
        ) : null}
        {r.kind === 'TRANSFER' ? null : (
          <Field id="dec-amount" label={t.recalcs.decideAmount}>
            <MoneyInput id="dec-amount" value={amount} onChange={setAmount} />
          </Field>
        )}
        <Field id="dec-comment" label={`${t.common.comment} *`}>
          <Textarea
            id="dec-comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button
          variant="outline"
          disabled={!comment.trim() || decide.isPending}
          onClick={() => decide.mutate('REJECT')}
        >
          {t.recalcs.reject}
        </Button>
        <Button
          disabled={
            !comment.trim() ||
            !r.charge ||
            (r.kind !== 'TRANSFER' && !isMoney(amount)) ||
            decide.isPending
          }
          onClick={() => decide.mutate('APPROVE')}
        >
          {t.recalcs.approve}
        </Button>
      </DialogFooter>
    </>
  );
}
