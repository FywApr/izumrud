import type { PayoutStatus, PayrollLineStatus, PayrollPeriodStatus } from '@izumrud/shared';
import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { FormField } from '@/components/common/FormField';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import {
  classifyConflict,
  classifySelfAction,
  lineStatusTone,
  type SelfActionKind,
} from './accruals-utils';

const PERIOD_TONE: Record<PayrollPeriodStatus, StatusTone> = {
  DRAFT: 'neutral',
  ON_APPROVAL: 'warning',
  APPROVED: 'success',
  PAID: 'info',
};

export function PeriodStatusBadge({ status }: { status: PayrollPeriodStatus }) {
  const m = useMessages().pay.acc.period;
  return <StatusBadge label={m.statuses[status]} tone={PERIOD_TONE[status]} />;
}

const PAYOUT_TONE: Record<PayoutStatus, StatusTone> = {
  TO_PAY: 'warning',
  IN_PROGRESS: 'info',
  PAID: 'success',
  NOT_REQUIRED: 'neutral',
};

/** Статус выплаты по ведомости (ТЗ 2.3.16): производный от выплат B9, приходит с сервера. */
export function PayoutStatusBadge({ status }: { status: PayoutStatus }) {
  const m = useMessages().pay.acc.table;
  return <StatusBadge label={m.payoutStatuses[status] ?? status} tone={PAYOUT_TONE[status]} />;
}

export function LineStatusBadge({ status }: { status: PayrollLineStatus }) {
  const m = useMessages().pay.acc.panel;
  return <StatusBadge label={m.lineStatuses[status] ?? status} tone={lineStatusTone(status)} />;
}

/** Ошибка действия: 409 различается (одновременный расчёт / нужен перезапуск), остальное — сообщение сервера. */
export function ActionError({
  error,
  onRestart,
  restarting,
}: {
  error: unknown;
  onRestart?: () => void;
  restarting?: boolean;
}) {
  const m = useMessages().pay.acc.conflict;
  if (!error) return null;
  const e = toApiError(error);
  const self = classifySelfAction(error);
  if (self) return <SelfActionAlert kind={self} />;
  const kind = classifyConflict(error);
  const title =
    kind === 'CONCURRENT' ? m.concurrentTitle : kind === 'RESTART' ? m.restartTitle : m.otherTitle;
  const text = kind === 'CONCURRENT' ? m.concurrentText : kind === 'RESTART' ? m.restartText : null;
  return (
    <div
      role="alert"
      data-testid={kind ? `conflict-${kind.toLowerCase()}` : 'action-error'}
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-destructive">{title}</p>
        {text ? <p>{text}</p> : null}
        <p className="break-words text-muted-foreground">{e.message}</p>
        {e.details?.length ? (
          <ul className="list-disc pl-4 text-muted-foreground">
            {e.details.flatMap((d) => d.messages.map((x) => <li key={`${d.field}-${x}`}>{x}</li>))}
          </ul>
        ) : null}
        {kind === 'RESTART' && onRestart ? (
          <Button size="sm" variant="outline" onClick={onRestart} disabled={restarting}>
            {m.restartButton}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** 403 разделения обязанностей: понятное объяснение вместо общего «Действие не выполнено». */
export function SelfActionAlert({ kind }: { kind: SelfActionKind }) {
  const m = useMessages().pay.acc.conflict;
  const [title, text] =
    kind === 'SELF_APPROVAL'
      ? [m.selfApprovalTitle, m.selfApprovalText]
      : [m.selfActionTitle, m.selfActionText];
  return (
    <div
      role="alert"
      data-testid={`self-${kind === 'SELF_APPROVAL' ? 'approval' : 'action'}-forbidden`}
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-destructive">{title}</p>
        <p className="text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

/** Диалог с обязательным основанием (возврат периода, отмена разовой записи). Пустое основание не отправляется. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  label,
  requiredMessage,
  confirmLabel,
  pending,
  error,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  requiredMessage: string;
  confirmLabel: string;
  pending?: boolean;
  /** Ошибка сервера показывается внутри диалога, чтобы её не закрывал модальный слой. */
  error?: unknown;
  onSubmit: (reason: string) => void;
}) {
  const common = useMessages().pay.acc.common;
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const empty = reason.trim() === '';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setReason('');
          setTouched(false);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!empty) onSubmit(reason.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <FormField label={label} required error={touched && empty ? requiredMessage : undefined}>
            <Textarea
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <ActionError error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {common.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
