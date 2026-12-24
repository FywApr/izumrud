import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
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
import { Textarea } from '@/components/ui/textarea';
import { tasksApi } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { Field, Money, MoneyInput } from './finance-ui';
import { humanizeDescription, isMoney, useFinanceMessages } from './finance-utils';
import type { TaskOperationParams } from './task-operation-utils';

/** Баннер «Операция по запросу Z-…» со ссылкой на карточку запроса. */
export function TaskOperationBanner({
  op,
  closesTask,
  allowed,
}: {
  op: TaskOperationParams;
  /** Операция передаёт taskId на сервер и закрывает запрос. */
  closesTask: boolean;
  allowed: boolean;
}) {
  const t = useFinanceMessages();
  const task = useQuery({
    queryKey: ['tasks', op.taskId],
    queryFn: () => tasksApi.get(op.taskId),
  });
  return (
    <div
      role="status"
      className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
      data-testid="task-operation-banner"
    >
      <div className="min-w-0">
        <p className="font-medium">
          {task.data ? t.taskOp.banner(task.data.number) : t.taskOp.bannerLoading}
        </p>
        <p className="text-xs">
          {!allowed ? t.taskOp.noPermission : closesTask ? t.taskOp.closesTask : null}
        </p>
      </div>
      <Link to={`/tasks/${op.taskId}`} className="shrink-0 text-sm font-medium underline">
        {t.taskOp.back}
      </Link>
    </div>
  );
}

/** Корректировка / списание долга по запросу: выбор начисления, сумма и причина, taskId на сервер. */
export function TaskAdjustDialog({
  open,
  onOpenChange,
  child,
  op,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  child: { id: string; fullName: string };
  op: TaskOperationParams;
}) {
  const kind = op.op === 'DEBT_WRITE_OFF' ? 'WRITE_OFF' : 'CORRECTION';
  const t = useFinanceMessages();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] min-w-0 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.taskOp.adjustTitle[kind]}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        {open ? (
          <AdjustByTaskForm child={child} op={op} kind={kind} onDone={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AdjustByTaskForm({
  child,
  op,
  kind,
  onDone,
}: {
  child: { id: string };
  op: TaskOperationParams;
  kind: 'CORRECTION' | 'WRITE_OFF';
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [requestKey] = useState(newRequestKey);
  const [chargeId, setChargeId] = useState('');
  const [amount, setAmount] = useState(op.amount ?? '');
  const [direction, setDirection] = useState<'DECREASE' | 'INCREASE'>('DECREASE');
  const [reason, setReason] = useState('');
  const charges = useQuery({
    queryKey: ['finance', 'charges', 'task-op', child.id],
    queryFn: () => financeApi.charges({ childId: child.id, page: 1, pageSize: 100 }),
  });
  const options = (charges.data?.items ?? []).filter(
    (c) => kind === 'CORRECTION' || Number(c.remaining) > 0,
  );
  const chosen = options.find((c) => c.id === chargeId);
  const save = useMutation({
    mutationFn: () =>
      financeApi.adjustCharge(chargeId, {
        kind,
        amount,
        ...(kind === 'CORRECTION' ? { direction } : {}),
        reason: reason.trim(),
        taskId: op.taskId,
        requestKey,
      }),
    onSuccess: () => {
      toast.success(t.taskOp.done);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <div className="min-w-0 space-y-3">
        {op.debtRef ? <p className="text-xs text-muted-foreground">{op.debtRef}</p> : null}
        {charges.error ? (
          <p role="alert" className="text-sm text-destructive">
            {toApiError(charges.error).message}
          </p>
        ) : null}
        <FieldSelect
          label={`${t.taskOp.charge} *`}
          value={chargeId}
          onChange={(v) => {
            setChargeId(v);
            const c = options.find((x) => x.id === v);
            if (c && kind === 'WRITE_OFF' && !op.amount) setAmount(c.remaining);
          }}
          options={options.map((c) => ({
            value: c.id,
            label: `${c.number} · ${humanizeDescription(c.period)} · ${c.tariff.name}`,
          }))}
          placeholder={options.length || charges.isLoading ? undefined : t.taskOp.noCharges}
        />
        {chosen ? (
          <p className="text-xs text-muted-foreground">
            {t.charges.remaining}: <Money value={chosen.remaining} />
          </p>
        ) : null}
        {kind === 'CORRECTION' ? (
          <div role="radiogroup" aria-label={t.taskOp.direction} className="flex gap-2">
            {(['DECREASE', 'INCREASE'] as const).map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                role="radio"
                aria-checked={direction === d}
                variant={direction === d ? 'default' : 'outline'}
                onClick={() => setDirection(d)}
              >
                {d === 'DECREASE' ? t.charges.decrease : t.charges.increase}
              </Button>
            ))}
          </div>
        ) : null}
        <Field id="task-adj-amount" label={`${t.common.amount}, ₸`}>
          <MoneyInput id="task-adj-amount" value={amount} onChange={setAmount} />
        </Field>
        <Field id="task-adj-reason" label={`${t.common.reason} *`}>
          <Textarea
            id="task-adj-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!chargeId || !isMoney(amount) || !reason.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}
