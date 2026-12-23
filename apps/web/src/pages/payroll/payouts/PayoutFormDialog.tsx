import { DateField } from '@/components/common/DateField';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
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
import { Input } from '@/components/ui/input';
import { payrollPayoutsApi } from '@/shared/api/payroll-payouts-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { newRequestKey } from '../accruals/accruals-utils';
import { PayoutError } from './payout-ui';
import {
  METHOD_MAX,
  REFERENCE_MAX,
  payoutBody,
  validatePayout,
  type PayoutFormValues,
} from './payout-utils';

const EMPTY: PayoutFormValues = { amount: '', paidOn: '', method: '', reference: '' };

/**
 * Регистрация фактической выплаты (ТЗ 2.3.12). Ключ идемпотентности создаётся при открытии формы и
 * сохраняется при повторной отправке (двойной клик, сбой сети) — сервер не создаст вторую операцию.
 */
export function PayoutFormDialog({
  open,
  onOpenChange,
  statementId,
  remaining,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  statementId: string;
  /** Остаток к выплате из ответа сервера. */
  remaining: string;
}) {
  const m = useMessages().payPay.form;
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [values, setValues] = useState<PayoutFormValues>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [key, setKey] = useState(newRequestKey);
  const errors = validatePayout(values, remaining, today, m.errors);
  const valid = Object.keys(errors).length === 0;
  const reset = () => {
    setValues(EMPTY);
    setTouched(false);
    setKey(newRequestKey());
    save.reset();
  };
  const save = useMutation({
    mutationFn: () =>
      payrollPayoutsApi.register(statementId, { ...payoutBody(values), requestKey: key }),
    onSuccess: (r) => {
      toast.success(r.reused ? m.reused : m.saved);
      if (r.periodStatus === 'PAID') toast.info(m.periodClosed);
      reset();
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ['payroll-calc'] });
      void qc.invalidateQueries({ queryKey: ['payroll-payouts'] });
    },
  });
  const set = (k: keyof PayoutFormValues) => (v: string) => setValues((s) => ({ ...s, [k]: v }));
  const show = (k: keyof PayoutFormValues) =>
    touched || values[k].trim() !== '' ? errors[k] : undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !save.isPending) reset();
        if (!save.isPending) onOpenChange(next);
      }}
    >
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          aria-label={m.title}
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (valid && !save.isPending) save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{m.title}</DialogTitle>
            <DialogDescription>{m.description}</DialogDescription>
          </DialogHeader>
          <p className="rounded-lg border bg-muted/30 p-2 text-sm" data-testid="payout-remaining">
            {m.remainingHint} <Money value={remaining} strong />
          </p>
          <FormField label={m.amount} required error={show('amount')}>
            <Input
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={values.amount}
              onChange={(e) => set('amount')(e.target.value.replace(/[^\d.,]/g, ''))}
            />
          </FormField>
          <FormField label={m.paidOn} required error={touched ? errors.paidOn : undefined}>
            <DateField
              clearable
              max={today}
              value={values.paidOn}
              onChange={(v) => set('paidOn')(v)}
            />
          </FormField>
          <FormField label={m.method} required error={show('method')}>
            <Input
              maxLength={METHOD_MAX}
              autoComplete="off"
              placeholder={m.methodPlaceholder}
              value={values.method}
              onChange={(e) => set('method')(e.target.value)}
            />
          </FormField>
          <FormField label={m.reference} error={show('reference')}>
            <Input
              maxLength={REFERENCE_MAX}
              autoComplete="off"
              placeholder={m.referencePlaceholder}
              value={values.reference}
              onChange={(e) => set('reference')(e.target.value)}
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
                onOpenChange(false);
              }}
            >
              {m.cancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {m.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
