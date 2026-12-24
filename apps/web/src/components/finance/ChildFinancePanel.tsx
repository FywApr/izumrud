import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, FileDown, FileText, Receipt } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ChargesPanel } from '@/pages/finance/ChargesPanel';
import { RecalcsPanel } from '@/pages/finance/RecalcsPanel';
import { RefundDialog, RefundsPanel } from '@/pages/finance/RefundsPanels';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { saveBlob } from '@/shared/lib/files';
import { formatDateTime, formatMoney } from '@/shared/lib/format';
import { AddPaymentDialog } from './AddPaymentDialog';
import { Field, Money, MoneyInput } from './finance-ui';
import { humanizeDescription, isMoney, monthLabel, useFinanceMessages } from './finance-utils';
import { RecalcDialog } from './RecalcDialog';
import { TaskAdjustDialog, TaskOperationBanner } from './TaskOperation';
import {
  TASK_OPERATION_PARAM_KEYS,
  parseTaskOperation,
  recalcPresetFrom,
} from './task-operation-utils';

const TASK_OP_PERMISSION: Record<string, PermissionCode> = {
  RECALCULATION: PERMISSIONS.FINANCE_RECALC_REQUEST,
  REFUND: PERMISSIONS.FINANCE_REFUNDS_MANAGE,
  PAYMENT: PERMISSIONS.FINANCE_PAYMENTS_CREATE,
  DEBT_WRITE_OFF: PERMISSIONS.FINANCE_DEBT_WRITE_OFF,
  CHARGE_CORRECTION: PERMISSIONS.FINANCE_RECALC_APPROVE,
};
/** Операции, передающие taskId (запрос связывается и закрывается сервером). */
const TASK_OP_CLOSES = new Set([
  'RECALCULATION',
  'REFUND',
  'DEBT_WRITE_OFF',
  'CHARGE_CORRECTION',
  'PAYMENT',
]);

/** Финансы ребёнка (ТЗ 2.1.2, 2.2.6, 2.2.11): единый лицевой счёт, история, выписка, операции. */
export function ChildFinancePanel({ child }: { child: { id: string; fullName: string } }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [payOpen, setPayOpen] = useState(false);
  const [recalcOpen, setRecalcOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  // После оформления услуги: «Использовать остаток лицевого счёта?» (ТЗ 2.2.11).
  const [offsetOpen, setOffsetOpen] = useState(params.get('offset') === '1');
  const closeOffset = (o: boolean) => {
    setOffsetOpen(o);
    if (!o && params.has('offset')) {
      const next = new URLSearchParams(params);
      next.delete('offset');
      setParams(next, { replace: true });
    }
  };
  // «Выполнить из запроса» (Замечания 1.9): параметры читаются один раз, затем очищаются из URL.
  const [taskOp, setTaskOp] = useState(() => parseTaskOperation(params));
  const taskOpAllowed = taskOp ? can(TASK_OP_PERMISSION[taskOp.op]!) : false;
  const [taskOpOpen, setTaskOpOpen] = useState(true);
  const closeTaskOp = (o: boolean) => {
    if (o) return;
    setTaskOpOpen(false);
    setTaskOp(null);
    const next = new URLSearchParams(params);
    for (const k of TASK_OPERATION_PARAM_KEYS) next.delete(k);
    setParams(next, { replace: true });
    void qc.invalidateQueries({ queryKey: ['tasks'] });
  };
  const showTaskOp = (op: string) => taskOp?.op === op && taskOpAllowed && taskOpOpen;
  const account = useQuery({
    queryKey: ['finance', 'account', child.id],
    queryFn: () => financeApi.account(child.id),
  });
  const history = useQuery({
    queryKey: ['finance', 'history', child.id],
    queryFn: () => financeApi.history(child.id),
  });
  const statement = useQuery({
    queryKey: ['finance', 'statement', child.id],
    queryFn: () => financeApi.statement(child.id),
  });
  const invoice = useMutation({
    mutationFn: () => financeApi.createInvoice(child.id),
    onSuccess: (inv) => {
      toast.success(t.accounts.invoiceCreated(inv.number));
      void qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const a = account.data;
  return (
    <div className="space-y-4" data-testid="child-finance">
      {taskOp ? (
        <TaskOperationBanner
          op={taskOp}
          closesTask={TASK_OP_CLOSES.has(taskOp.op)}
          allowed={taskOpAllowed}
        />
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          [t.accounts.debt, a?.debt],
          [t.accounts.tileCharged, a?.charged],
          [t.accounts.tilePaid, a?.paid],
          [t.accounts.balance, a?.balance],
        ].map(([label, value]) => (
          <div key={label} className="surface p-3" data-testid="child-finance-tile">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-lg font-semibold">
              <Money value={value} />
            </p>
          </div>
        ))}
      </div>
      {a ? (
        <p className="text-xs text-muted-foreground" data-testid="child-finance-extra">
          {t.accounts.reserved}: <Money value={a.reserved} /> · {t.accounts.available}:{' '}
          <Money value={a.available} />
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {can(PERMISSIONS.FINANCE_PAYMENTS_CREATE) ? (
          <Button onClick={() => setPayOpen(true)}>
            <Banknote className="size-4" aria-hidden />
            {t.payments.add}
          </Button>
        ) : null}
        {can(PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE) &&
        a &&
        Number(a.available) > 0 &&
        a.openCharges.length ? (
          <Button variant="outline" onClick={() => setOffsetOpen(true)}>
            {t.accounts.offset}
          </Button>
        ) : null}
        {can(PERMISSIONS.FINANCE_RECALC_REQUEST) ? (
          <Button variant="outline" onClick={() => setRecalcOpen(true)}>
            <FileText className="size-4" aria-hidden />
            {t.recalcs.add}
          </Button>
        ) : null}
        {can(PERMISSIONS.FINANCE_PAYMENTS_CREATE) && a && Number(a.debt) > 0 ? (
          <Button variant="outline" disabled={invoice.isPending} onClick={() => invoice.mutate()}>
            <Receipt className="size-4" aria-hidden />
            {t.accounts.invoice}
          </Button>
        ) : null}
        <Button
          variant="outline"
          onClick={async () => {
            try {
              saveBlob(
                await financeApi.statementPdf(child.id),
                `vypiska-${child.id.slice(0, 8)}.pdf`,
              );
            } catch (e) {
              toast.error(toApiError(e).message);
            }
          }}
        >
          <FileDown className="size-4" aria-hidden />
          {t.common.pdf}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t.accounts.single} {t.accounts.statementText}
      </p>
      <Tabs defaultValue="history">
        <div className="-mx-1 overflow-x-auto px-1">
          <TabsList className="w-max">
            <TabsTrigger value="history">{t.accounts.history}</TabsTrigger>
            <TabsTrigger value="statement">{t.accounts.statement}</TabsTrigger>
            {can(PERMISSIONS.FINANCE_CHARGES_READ) ? (
              <TabsTrigger value="charges">{t.childTab.charges}</TabsTrigger>
            ) : null}
            <TabsTrigger value="recalcs">{t.childTab.recalcs}</TabsTrigger>
            <TabsTrigger value="refunds">{t.childTab.refunds}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="history">
          <Card className="surface">
            <CardContent className="overflow-x-auto pt-4">
              {history.data?.length ? (
                <>
                  <ul className="space-y-2 md:hidden" data-testid="finance-history-cards">
                    {[...history.data].reverse().map((e, i) => (
                      <li
                        key={`${e.ref.id}-${e.kind}-${i}`}
                        className="min-w-0 rounded-lg border p-3 text-sm"
                      >
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(e.at)}
                        </p>
                        <p className="font-medium break-words">
                          {e.ref.type === 'charge' ? (
                            <Link className="hover:underline" to={`/finance/charges/${e.ref.id}`}>
                              {humanizeDescription(e.description)}
                            </Link>
                          ) : (
                            humanizeDescription(e.description)
                          )}
                        </p>
                        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                          <dt className="text-muted-foreground">{t.accounts.debtDelta}</dt>
                          <dd className="text-right">
                            <Money value={e.debtDelta} />
                          </dd>
                          <dt className="text-muted-foreground">{t.accounts.balanceDelta}</dt>
                          <dd className="text-right">
                            <Money value={e.balanceDelta} />
                          </dd>
                          <dt className="text-muted-foreground">{t.accounts.debtAfter}</dt>
                          <dd className="text-right">
                            <Money value={e.debtAfter} />
                          </dd>
                          <dt className="text-muted-foreground">{t.accounts.balanceAfter}</dt>
                          <dd className="text-right">
                            <Money value={e.balanceAfter} />
                          </dd>
                          <dt className="text-muted-foreground">{t.common.author}</dt>
                          <dd className="text-right break-words">
                            {e.author?.fullName ?? 'Система'}
                          </dd>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <table className="hidden w-full text-sm md:table" data-testid="finance-history">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="py-1 pr-2">{t.common.date}</th>
                        <th className="py-1 pr-2">Операция</th>
                        <th className="py-1 pr-2 text-right">{t.accounts.debtAfter}</th>
                        <th className="py-1 pr-2 text-right">{t.accounts.balanceAfter}</th>
                        <th className="py-1">{t.common.author}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {[...history.data].reverse().map((e, i) => (
                        <tr key={`${e.ref.id}-${e.kind}-${i}`}>
                          <td className="py-1.5 pr-2 whitespace-nowrap tabular-nums">
                            {formatDateTime(e.at)}
                          </td>
                          <td className="py-1.5 pr-2">
                            {e.ref.type === 'charge' ? (
                              <Link className="hover:underline" to={`/finance/charges/${e.ref.id}`}>
                                {humanizeDescription(e.description)}
                              </Link>
                            ) : (
                              humanizeDescription(e.description)
                            )}
                          </td>
                          <td className="py-1.5 pr-2 text-right">
                            <Money value={e.debtAfter} />
                          </td>
                          <td className="py-1.5 pr-2 text-right">
                            <Money value={e.balanceAfter} />
                          </td>
                          <td className="py-1.5 text-xs">{e.author?.fullName ?? 'Система'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{t.common.none}</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="statement">
          <Card className="surface">
            <CardHeader>
              <CardTitle className="text-base">{t.accounts.statement}</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {statement.data?.months.length ? (
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1">{t.accounts.month}</th>
                      <th className="py-1 text-right">{t.accounts.charged}</th>
                      <th className="py-1 text-right">{t.accounts.recalculated}</th>
                      <th className="py-1 text-right">{t.accounts.paid}</th>
                      <th className="py-1 text-right">{t.accounts.refunded}</th>
                      <th className="py-1 text-right">{t.accounts.closingDebt}</th>
                      <th className="py-1 text-right">{t.accounts.closingBalance}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {statement.data.months.map((m) => (
                      <tr key={m.month}>
                        <td className="py-1.5 first-letter:uppercase">{monthLabel(m.month)}</td>
                        {[
                          m.charged,
                          m.recalculated,
                          m.paid,
                          m.refunded,
                          m.closingDebt,
                          m.closingBalance,
                        ].map((v, i) => (
                          <td key={i} className="py-1.5 text-right">
                            <Money value={v} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-sm text-muted-foreground">{t.common.none}</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        {can(PERMISSIONS.FINANCE_CHARGES_READ) ? (
          <TabsContent value="charges">
            <ChargesPanel childId={child.id} />
          </TabsContent>
        ) : null}
        <TabsContent value="recalcs">
          <RecalcsPanel childId={child.id} />
        </TabsContent>
        <TabsContent value="refunds">
          <RefundsPanel childId={child.id} child={child} />
        </TabsContent>
      </Tabs>
      <AddPaymentDialog open={payOpen} onOpenChange={setPayOpen} child={child} />
      <RecalcDialog open={recalcOpen} onOpenChange={setRecalcOpen} child={child} />
      {taskOp ? (
        <>
          <RecalcDialog
            open={showTaskOp('RECALCULATION')}
            onOpenChange={closeTaskOp}
            child={child}
            preset={recalcPresetFrom(taskOp)}
          />
          <RefundDialog
            open={showTaskOp('REFUND')}
            onOpenChange={closeTaskOp}
            child={child}
            preset={{ ...(taskOp.amount ? { amount: taskOp.amount } : {}), taskId: taskOp.taskId }}
          />
          <AddPaymentDialog
            open={showTaskOp('PAYMENT')}
            onOpenChange={closeTaskOp}
            child={child}
            presetAmount={taskOp.amount ?? undefined}
            presetTaskId={taskOp.taskId}
          />
          <TaskAdjustDialog
            open={showTaskOp('DEBT_WRITE_OFF') || showTaskOp('CHARGE_CORRECTION')}
            onOpenChange={closeTaskOp}
            child={child}
            op={taskOp}
          />
        </>
      ) : null}
      <OffsetDialog childId={child.id} open={offsetOpen} onOpenChange={closeOffset} />
    </div>
  );
}

/**
 * Зачёт остатка лицевого счёта (ТЗ 2.2.11): только после подтверждения; используется и после
 * оформления новой услуги («Использовать остаток лицевого счёта»).
 */
export function OffsetDialog({
  childId,
  open,
  onOpenChange,
  onlyChargeIds,
}: {
  childId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onlyChargeIds?: string[];
}) {
  const t = useFinanceMessages();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.accounts.offsetTitle}</DialogTitle>
          <DialogDescription>{t.accounts.offsetText}</DialogDescription>
          <OfferLine childId={childId} />
        </DialogHeader>
        {open ? (
          <OffsetForm
            childId={childId}
            onlyChargeIds={onlyChargeIds}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function OffsetForm({
  childId,
  onlyChargeIds,
  onDone,
}: {
  childId: string;
  onlyChargeIds?: string[];
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const account = useQuery({
    queryKey: ['finance', 'account', childId],
    queryFn: () => financeApi.account(childId),
  });
  const open = (account.data?.openCharges ?? []).filter(
    (c) => !onlyChargeIds || onlyChargeIds.includes(c.id),
  );
  const [selected, setSelected] = useState<string[] | null>(null);
  const chosen = selected ?? open.map((c) => c.id);
  // По умолчанию — весь доступный остаток: сервер зачтёт не больше долга выбранных начислений,
  // незачтённое останется на счёте (денежная арифметика — только на сервере).
  const [amount, setAmount] = useState<string | null>(null);
  const value = amount ?? account.data?.available ?? '';
  const save = useMutation({
    mutationFn: () =>
      financeApi.offset({
        childId,
        amount: value,
        chargeIds: chosen,
        expectedVersion: account.data!.version,
        confirm: true,
      }),
    onSuccess: (r) => {
      toast.success(t.accounts.offsetDone(r.used));
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <div className="space-y-3 text-sm">
        <p>
          {t.accounts.available}: <Money value={account.data?.available} strong />
        </p>
        {open.map((c) => (
          <label key={c.id} className="flex items-center gap-2">
            <Checkbox
              checked={chosen.includes(c.id)}
              onCheckedChange={(v) =>
                setSelected(v ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))
              }
            />
            <span className="min-w-0 flex-1 truncate">
              {c.number} · {humanizeDescription(c.title)} · {humanizeDescription(c.period)}
            </span>
            <Money value={c.remaining} />
          </label>
        ))}
        <Field id="offset-amount" label={`${t.common.amount}, ₸`}>
          <MoneyInput id="offset-amount" value={value} onChange={setAmount} />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!account.data || !chosen.length || !isMoney(value) || save.isPending}
          onClick={() => save.mutate()}
          data-testid="offset-confirm"
        >
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

function OfferLine({ childId }: { childId: string }) {
  const t = useFinanceMessages();
  const account = useQuery({
    queryKey: ['finance', 'account', childId],
    queryFn: () => financeApi.account(childId),
  });
  return account.data ? (
    <p className="text-sm font-medium">
      {t.accounts.offsetOffer(formatMoney(account.data.available))}
    </p>
  ) : null;
}
