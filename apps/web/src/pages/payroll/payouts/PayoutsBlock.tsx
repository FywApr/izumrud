import { PERMISSIONS, type PayrollPayoutView, type PayrollStatementDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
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
import { downloadBlob } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { payrollPayoutsApi } from '@/shared/api/payroll-payouts-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { PayoutStatusBadge } from '../accruals/accruals-ui';
import { newRequestKey } from '../accruals/accruals-utils';
import { PayoutError } from './payout-ui';
import { canRegisterPayout, canReversePayout, isTemplateMissing } from './payout-utils';
import { PayoutFormDialog } from './PayoutFormDialog';

/**
 * Блок «Выплаты» в боковой панели ведомости (ТЗ 2.3.12, 2.3.16): операции с автором, датой, способом и
 * реквизитами; регистрация и отмена — только по утверждённому периоду и с правом payroll.payouts.manage.
 */
export function PayoutsBlock({ detail }: { detail: PayrollStatementDetail }) {
  const m = useMessages().payPay.block;
  const { can } = useAuth();
  const canRead = can(PERMISSIONS.PAYROLL_READ);
  const canManage = can(PERMISSIONS.PAYROLL_PAYOUTS_MANAGE);
  const approved = detail.periodStatus === 'APPROVED' || detail.periodStatus === 'PAID';
  const [formOpen, setFormOpen] = useState(false);
  const [reversing, setReversing] = useState<PayrollPayoutView | null>(null);
  const q = useQuery({
    queryKey: ['payroll-payouts', 'statement', detail.id],
    queryFn: () => payrollPayoutsApi.statementPayouts(detail.id),
    enabled: canRead && approved,
  });
  const data = q.data;

  return (
    <section
      aria-labelledby="payouts-block-title"
      className="space-y-2"
      data-testid="payouts-block"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="payouts-block-title" className="text-sm font-semibold">
          {m.title}
        </h3>
        {canRead && approved && detail.isCurrent ? (
          <PayslipPdfButton statementId={detail.id} month={detail.month} />
        ) : null}
      </div>
      {!canRead ? (
        <p className="text-sm text-muted-foreground">{m.noRights}</p>
      ) : !approved ? (
        <p className="rounded-lg border bg-muted/30 p-2 text-sm text-muted-foreground">
          {m.notApproved}
        </p>
      ) : q.isPending ? (
        <LoadingSkeleton variant="card" />
      ) : q.isError ? (
        <ErrorState
          title={m.loadFailed}
          description={toApiError(q.error).message}
          onRetry={() => void q.refetch()}
        />
      ) : data ? (
        <>
          <dl
            className="grid grid-cols-1 gap-2 rounded-xl border bg-muted/20 p-3 text-sm sm:grid-cols-2"
            aria-label={m.title}
            data-testid="payouts-summary"
          >
            <div>
              <dt className="text-xs text-muted-foreground">{m.net}</dt>
              <dd>
                <Money value={data.net} strong />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{m.status}</dt>
              <dd>
                <PayoutStatusBadge status={data.summary.status} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{m.paid}</dt>
              <dd>
                <Money value={data.summary.paid} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{m.remaining}</dt>
              <dd>
                <Money value={data.summary.remaining} strong />
              </dd>
            </div>
          </dl>
          {detail.periodStatus === 'PAID' ? (
            <p role="status" className="text-sm text-muted-foreground">
              {m.periodPaid}
            </p>
          ) : null}
          {!detail.isCurrent ? (
            <p className="text-sm text-muted-foreground">{m.notCurrent}</p>
          ) : null}
          {data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.empty}</p>
          ) : (
            <ul className="space-y-2" aria-label={m.listLabel}>
              {data.items.map((it) => (
                <PayoutItem
                  key={it.id}
                  item={it}
                  canReverse={canReversePayout(
                    it,
                    detail.periodStatus,
                    detail.isCurrent,
                    canManage,
                  )}
                  onReverse={() => setReversing(it)}
                />
              ))}
            </ul>
          )}
          {canRegisterPayout(detail.periodStatus, detail.isCurrent, canManage, data) ? (
            <Button size="sm" onClick={() => setFormOpen(true)}>
              {m.register}
            </Button>
          ) : canManage && detail.periodStatus === 'APPROVED' && detail.isCurrent ? (
            <p className="text-sm text-muted-foreground">{m.nothingToPay}</p>
          ) : null}
          <PayoutFormDialog
            open={formOpen}
            onOpenChange={setFormOpen}
            statementId={detail.id}
            remaining={data.summary.remaining}
          />
          <ReverseDialog
            statementId={detail.id}
            payout={reversing}
            onClose={() => setReversing(null)}
          />
        </>
      ) : null}
    </section>
  );
}

function PayoutItem({
  item,
  canReverse,
  onReverse,
}: {
  item: PayrollPayoutView;
  canReverse: boolean;
  onReverse: () => void;
}) {
  const m = useMessages().payPay.block;
  const isReversal = item.kind === 'REVERSAL';
  return (
    <li
      className="space-y-1 rounded-lg border p-2 text-sm"
      data-testid="payout-item"
      data-kind={item.kind}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {isReversal ? m.reversal : m.payout}
          <Money value={item.amount} strong />
          {item.reversed ? <StatusBadge label={m.reversed} tone="neutral" /> : null}
        </span>
        {canReverse ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={m.reverseFor(formatDate(item.paidOn), formatMoney(item.amount))}
            onClick={onReverse}
          >
            {m.reverse}
          </Button>
        ) : null}
      </div>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="inline">{m.paidOn}: </dt>
          <dd className="inline">{formatDate(item.paidOn)}</dd>
        </div>
        {!isReversal ? (
          <div>
            <dt className="inline">{m.method}: </dt>
            <dd className="inline break-words">{item.method}</dd>
          </div>
        ) : null}
        {item.reference ? (
          <div>
            <dt className="inline">{m.reference}: </dt>
            <dd className="inline break-words">{item.reference}</dd>
          </div>
        ) : null}
        {item.reason ? (
          <div className="sm:col-span-2">
            <dt className="inline">{m.reason}: </dt>
            <dd className="inline break-words">{item.reason}</dd>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <dt className="inline">{m.author}: </dt>
          <dd className="inline">
            {item.authorName ?? m.unknownAuthor} · {formatDateTime(item.createdAt)}
          </dd>
        </div>
      </dl>
    </li>
  );
}

/** Отмена выплаты отдельной записью: причина обязательна, исходная операция не меняется. */
function ReverseDialog({
  statementId,
  payout,
  onClose,
}: {
  statementId: string;
  payout: PayrollPayoutView | null;
  onClose: () => void;
}) {
  const m = useMessages().payPay.block;
  const common = useMessages().payPay.form;
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [key, setKey] = useState(newRequestKey);
  const empty = reason.trim() === '';
  const reset = () => {
    setReason('');
    setTouched(false);
    setKey(newRequestKey());
    save.reset();
  };
  const save = useMutation({
    mutationFn: () => payrollPayoutsApi.reverse(statementId, payout!.id, reason.trim(), key),
    onSuccess: () => {
      toast.success(m.reversedToast);
      reset();
      onClose();
      void qc.invalidateQueries({ queryKey: ['payroll-calc'] });
      void qc.invalidateQueries({ queryKey: ['payroll-payouts'] });
    },
  });
  return (
    <Dialog
      open={payout !== null}
      onOpenChange={(o) => {
        if (!o && !save.isPending) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!empty && payout && !save.isPending) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{m.reverseTitle}</DialogTitle>
            <DialogDescription>{m.reverseText}</DialogDescription>
          </DialogHeader>
          {payout ? (
            <p className="text-sm">
              {m.payout} <Money value={payout.amount} strong /> · {formatDate(payout.paidOn)} ·{' '}
              {payout.method}
            </p>
          ) : null}
          <FormField
            label={m.reverseReason}
            required
            error={touched && empty ? m.reverseReasonRequired : undefined}
          >
            <Textarea
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <PayoutError error={save.error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                reset();
                onClose();
              }}
            >
              {common.cancel}
            </Button>
            <Button type="submit" variant="destructive" disabled={save.isPending}>
              {m.reverseConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** PDF расчётного листа сотрудника для руководителя/бухгалтера (payroll.read). 409 — нет шаблона. */
export function PayslipPdfButton({ statementId, month }: { statementId: string; month: string }) {
  const m = useMessages().payPay;
  const pdf = useMutation({
    mutationFn: () => payrollPayoutsApi.statementPayslipPdf(statementId, month),
    onSuccess: (f) => downloadBlob(f.blob, f.fileName),
    onError: (e) =>
      toast.error(isTemplateMissing(e) ? m.payslip.templateMissingTitle : m.payslip.pdfFailed, {
        description: isTemplateMissing(e) ? m.payslip.templateMissingText : toApiError(e).message,
      }),
  });
  return (
    <Button size="sm" variant="outline" disabled={pdf.isPending} onClick={() => pdf.mutate()}>
      <FileDown className="size-4" aria-hidden />
      {pdf.isPending ? m.payslip.pdfPending : m.block.downloadPayslip}
    </Button>
  );
}
