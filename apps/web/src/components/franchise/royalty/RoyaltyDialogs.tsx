import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import type { RoyaltyDetailView, RoyaltyPaymentView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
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
import { royaltyApi } from '@/shared/api/royalty-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import {
  adjustSchema,
  paymentSchema,
  reverseSchema,
  type AdjustValues,
  type PaymentValues,
  type ReverseValues,
} from './royalty-schemas';
import {
  isConflict,
  newRequestKey,
  normalizeAmount,
  opErrorMessage,
  royaltyKeys,
} from './royalty-utils';

/** После операции: свежая карточка и пересчёт реестра/итогов (источник истины — сервер). */
function useAfterOperation() {
  const qc = useQueryClient();
  return (detail: RoyaltyDetailView, accrualId: string) => {
    qc.setQueryData(royaltyKeys.detail(accrualId), detail);
    void qc.invalidateQueries({ queryKey: royaltyKeys.all });
  };
}

function ErrorLine({ title, text }: { title?: string; text: string | null }) {
  if (!text) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
    >
      {title ? <p className="font-semibold">{title}</p> : null}
      <p>{text}</p>
    </div>
  );
}

interface CommonProps {
  onOpenChange: (open: boolean) => void;
}

/**
 * Регистрация оплаты (royalty.payments.manage). Ключ идемпотентности создаётся один раз при открытии
 * диалога: повторная отправка после сбоя сети не создаёт вторую оплату.
 */
export function PaymentDialog({
  accrual,
  onOpenChange,
}: CommonProps & { accrual: RoyaltyDetailView }) {
  const m = useMessages();
  const t = m.roy.payDialog;
  const after = useAfterOperation();
  const today = todayInAlmaty();
  const [requestKey] = useState(newRequestKey);
  const [error, setError] = useState<{ title?: string; text: string } | null>(null);
  const schema = useMemo(() => paymentSchema(m, today), [m, today]);
  const form = useForm<PaymentValues>({
    resolver: zodResolver(schema),
    defaultValues: { amount: '', paidOn: today, method: '', comment: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: PaymentValues) =>
      royaltyApi.pay(accrual.id as string, {
        amount: normalizeAmount(v.amount),
        paidOn: v.paidOn,
        ...(v.method ? { method: v.method } : {}),
        ...(v.comment ? { comment: v.comment } : {}),
        requestKey,
      }),
    onSuccess: (detail) => {
      toast.success(t.done);
      after(detail, accrual.id as string);
      onOpenChange(false);
    },
    onError: (e) =>
      setError(
        isConflict(e)
          ? {
              title: t.overpaymentTitle,
              text: `${t.overpaymentText} ${opErrorMessage(e, '')}`.trim(),
            }
          : { text: opErrorMessage(e, t.failed) },
      ),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <p className="text-sm">
            {t.debt}: <strong className="tabular-nums">{formatMoney(accrual.debt)}</strong>
          </p>
          <FormField
            label={t.amount}
            required
            description={t.amountHint}
            error={form.formState.errors.amount}
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('amount')} />
          </FormField>
          <FormField label={t.paidOn} required error={form.formState.errors.paidOn}>
            <ControlledDateField control={form.control} name="paidOn" max={today} />
          </FormField>
          <FormField label={t.method} error={form.formState.errors.method}>
            <Input maxLength={60} autoComplete="off" {...form.register('method')} />
          </FormField>
          <FormField label={t.comment} error={form.formState.errors.comment}>
            <Textarea rows={2} maxLength={1000} {...form.register('comment')} />
          </FormField>
          <ErrorLine {...(error?.title ? { title: error.title } : {})} text={error?.text ?? null} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="royalty-pay-submit">
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Сторно оплаты (royalty.payments.manage): причина обязательна, запись не удаляется. */
export function ReverseDialog({
  accrualId,
  payment,
  onOpenChange,
}: CommonProps & { accrualId: string; payment: RoyaltyPaymentView }) {
  const m = useMessages();
  const t = m.roy.reverseDialog;
  const after = useAfterOperation();
  const [requestKey] = useState(newRequestKey);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => reverseSchema(m), [m]);
  const form = useForm<ReverseValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: ReverseValues) =>
      royaltyApi.reverse(payment.id, { reason: v.reason, requestKey }),
    onSuccess: (detail) => {
      toast.success(t.done);
      after(detail, accrualId);
      onOpenChange(false);
    },
    onError: (e) => setError(opErrorMessage(e, t.failed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <p className="text-sm">
            {t.payment}: <strong className="tabular-nums">{formatMoney(payment.amount)}</strong> ·{' '}
            {formatDate(payment.paidOn)}
          </p>
          <FormField label={t.reason} required error={form.formState.errors.reason}>
            <Textarea rows={3} maxLength={1000} {...form.register('reason')} />
          </FormField>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={mutation.isPending}
              data-testid="royalty-reverse-submit"
            >
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Корректировка начисления (royalty.adjust, только область «Сеть»): сумма со знаком и причина. */
export function AdjustDialog({
  accrual,
  onOpenChange,
}: CommonProps & { accrual: RoyaltyDetailView }) {
  const m = useMessages();
  const t = m.roy.adjustDialog;
  const after = useAfterOperation();
  const [requestKey] = useState(newRequestKey);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => adjustSchema(m), [m]);
  const form = useForm<AdjustValues>({
    resolver: zodResolver(schema),
    defaultValues: { amount: '', reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: AdjustValues) =>
      royaltyApi.adjust(accrual.id as string, {
        amount: normalizeAmount(v.amount),
        reason: v.reason,
        requestKey,
      }),
    onSuccess: (detail) => {
      toast.success(t.done);
      after(detail, accrual.id as string);
      onOpenChange(false);
    },
    onError: (e) => setError(opErrorMessage(e, t.failed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField
            label={t.amount}
            required
            description={t.amountHint}
            error={form.formState.errors.amount}
          >
            <Input inputMode="decimal" autoComplete="off" {...form.register('amount')} />
          </FormField>
          <FormField label={t.reason} required error={form.formState.errors.reason}>
            <Textarea rows={3} maxLength={1000} {...form.register('reason')} />
          </FormField>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="royalty-adjust-submit">
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
