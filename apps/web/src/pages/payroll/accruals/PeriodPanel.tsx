import type { PayrollPeriodView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calculator, CheckCircle2, Send, Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { toApiError } from '@/shared/api/errors';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { ActionError, PeriodStatusBadge, ReasonDialog } from './accruals-ui';
import { newRequestKey, periodActions, type PayrollRights } from './accruals-utils';
import { Blockers } from './Blockers';
import { InfoNotices } from './InfoNotices';

/** Статус периода, действия по статусу и правам, последний запуск, блокеры утверждения (ТЗ 2.3.16). */
export function PeriodPanel({
  organizationId,
  month,
  period,
  rights,
  onOpenStatement,
}: {
  organizationId: string;
  month: string;
  period: PayrollPeriodView;
  rights: PayrollRights;
  onOpenStatement: (id: string) => void;
}) {
  const m = useMessages().pay.acc;
  const qc = useQueryClient();
  const actions = periodActions(period.status, rights);
  const runKey = useRef<string | null>(null);
  const [returning, setReturning] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['payroll-calc'] });

  const run = useMutation({
    mutationFn: () => {
      runKey.current ??= newRequestKey();
      return payrollCalcApi.run(organizationId, month, runKey.current);
    },
    onSuccess: (view) => {
      runKey.current = null;
      toast.success(view.reused ? m.actions.runReused : m.actions.runDone);
      void refresh();
    },
    onError: (e) => {
      // Конкурентный запуск не создаёт запись: ключ можно сохранить; иной отказ — новая попытка с новым ключом.
      if (toApiError(e).status !== 409) runKey.current = null;
    },
  });
  const submit = useMutation({
    mutationFn: () => payrollCalcApi.submit(organizationId, month),
    onSuccess: () => {
      toast.success(m.actions.submitted);
      void refresh();
    },
  });
  const approve = useMutation({
    mutationFn: () => payrollCalcApi.approve(organizationId, month),
    onSuccess: () => {
      toast.success(m.actions.approved);
      void refresh();
    },
  });
  const back = useMutation({
    mutationFn: (reason: string) => payrollCalcApi.returnToDraft(organizationId, month, reason),
    onSuccess: () => {
      setReturning(false);
      toast.success(m.actions.returned);
      void refresh();
    },
  });
  // Перед новым действием сбрасываем прошлые ошибки, чтобы не показывать устаревшее сообщение.
  const start = (action: () => void) => {
    for (const mu of [run, submit, approve, back]) mu.reset();
    action();
  };
  const busy = run.isPending || submit.isPending || approve.isPending || back.isPending;
  const error = run.error ?? submit.error ?? approve.error;
  const cr = period.currentRun;
  const noStatements = period.statementsCount === 0;
  const submitDisabled = busy || !period.canSubmit || noStatements;
  const approveDisabled = busy || !period.canSubmit;
  const closed = period.status === 'APPROVED' || period.status === 'PAID';

  return (
    <section aria-label={m.period.status} className="surface space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PeriodStatusBadge status={period.status} />
        {period.id ? (
          <span className="text-sm text-muted-foreground">
            {m.period.statementsCount(period.statementsCount)}
            {' · '}
            {m.period.unresolved(period.unresolvedCount)}
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">{m.period.notCalculated}</span>
        )}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {actions.run ? (
            <Button onClick={() => start(() => run.mutate())} disabled={busy}>
              <Calculator aria-hidden />
              {run.isPending ? m.actions.running : m.actions.run}
            </Button>
          ) : null}
          {actions.submit ? (
            <Button
              variant="outline"
              onClick={() => start(() => submit.mutate())}
              disabled={submitDisabled}
              aria-describedby={submitDisabled ? 'period-action-hint' : undefined}
            >
              <Send aria-hidden />
              {m.actions.submit}
            </Button>
          ) : null}
          {actions.approve ? (
            <ConfirmDialog
              trigger={
                <Button
                  disabled={approveDisabled}
                  aria-describedby={approveDisabled ? 'period-action-hint' : undefined}
                >
                  <CheckCircle2 aria-hidden />
                  {m.actions.approve}
                </Button>
              }
              title={m.actions.approveTitle}
              description={m.actions.approveText}
              confirmLabel={m.actions.approve}
              onConfirm={() => start(() => approve.mutate())}
            />
          ) : null}
          {actions.returnToDraft ? (
            <Button
              variant="outline"
              onClick={() => start(() => setReturning(true))}
              disabled={busy}
            >
              <Undo2 aria-hidden />
              {m.actions.return}
            </Button>
          ) : null}
        </div>
      </div>
      {(actions.submit && submitDisabled && !busy) ||
      (actions.approve && approveDisabled && !busy) ? (
        <p id="period-action-hint" className="text-sm text-muted-foreground">
          {actions.approve ? m.actions.approveBlocked : m.actions.submitBlocked}
        </p>
      ) : null}
      {closed ? <p className="text-sm text-muted-foreground">{m.period.closedHint}</p> : null}
      <ActionError
        error={error}
        onRestart={actions.run ? () => start(() => run.mutate()) : undefined}
        restarting={run.isPending}
      />

      {rights.canRead ? (
        period.totals ? (
          <dl
            aria-label={m.period.totals}
            className="grid grid-cols-1 gap-3 sm:grid-cols-3"
            data-testid="period-totals"
          >
            {(
              [
                ['accrued', m.period.accrued],
                ['taxes', m.period.taxes],
                ['net', m.period.net],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="rounded-xl border bg-muted/30 p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg">
                  <Money value={period.totals![k]} strong />
                </dd>
              </div>
            ))}
          </dl>
        ) : null
      ) : (
        <p className="text-sm text-muted-foreground">{m.period.amountsHidden}</p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-1 text-sm" data-testid="run-info">
          <h3 className="font-medium">{m.run.title}</h3>
          {cr ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">{m.run.status}</dt>
              <dd>{m.run.statuses[cr.status]}</dd>
              <dt className="text-muted-foreground">{m.run.started}</dt>
              <dd>{formatDateTime(cr.startedAt)}</dd>
              <dt className="text-muted-foreground">{m.run.finished}</dt>
              <dd>{formatDateTime(cr.finishedAt)}</dd>
              <dt className="text-muted-foreground">{m.run.cutoff}</dt>
              <dd>{formatDateTime(cr.cutoffAt)}</dd>
            </dl>
          ) : (
            <p className="text-muted-foreground">{m.run.none}</p>
          )}
        </div>
        {period.history.length > 0 ? (
          <div className="space-y-1 text-sm">
            <h3 className="font-medium">{m.run.history}</h3>
            <ul className="max-h-32 space-y-1 overflow-y-auto">
              {period.history.map((h) => (
                <li key={h.id} className="break-words">
                  <span className="text-muted-foreground">{formatDateTime(h.createdAt)}</span>{' '}
                  {m.run.historyActions[h.action] ?? h.action}
                  {h.authorName ? ` (${h.authorName})` : ''}
                  {h.reason ? ` — ${h.reason}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <InfoNotices period={period} />

      {period.status === 'DRAFT' || period.status === 'ON_APPROVAL' ? (
        <Blockers
          organizationId={organizationId}
          month={month}
          period={period}
          onOpenStatement={onOpenStatement}
        />
      ) : null}

      <ReasonDialog
        open={returning}
        onOpenChange={setReturning}
        title={m.actions.returnTitle}
        label={m.actions.returnReason}
        requiredMessage={m.actions.returnReasonRequired}
        confirmLabel={m.actions.returnConfirm}
        pending={back.isPending}
        error={back.error}
        onSubmit={(reason) => back.mutate(reason)}
      />
    </section>
  );
}
