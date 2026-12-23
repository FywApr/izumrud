import { zodResolver } from '@hookform/resolvers/zod';
import type { ExpenseView } from '@izumrud/shared';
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
import { Textarea } from '@/components/ui/textarea';
import { expensesApi } from '@/shared/api/pnl-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { createReverseSchema } from './expense-schema';
import { actionErrorMessage, newKey } from './pnl-utils';

function ReverseForm({ expense, onClose }: { expense: ExpenseView; onClose: () => void }) {
  const m = useMessages();
  const t = m.exp.reverse;
  const qc = useQueryClient();
  const schema = useMemo(() => createReverseSchema(m), [m]);
  const [requestKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<{ reason: string }>({
    resolver: zodResolver(schema),
    defaultValues: { reason: '' },
  });
  const reverse = useMutation({
    mutationFn: (reason: string) => expensesApi.reverse(expense.id, { reason, requestKey }),
    onSuccess: () => {
      toast.success(t.saved);
      void qc.invalidateQueries({ queryKey: ['expenses'] });
      void qc.invalidateQueries({ queryKey: ['pnl'] });
      onClose();
    },
    onError: (e) => setError(actionErrorMessage(e, t.failed, m)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        reverse.mutate(v.reason.trim());
      })}
    >
      <p className="text-sm">
        {expense.category.name} · {formatMoney(expense.amount)} · {expense.basis}
      </p>
      <FormField label={t.reason} required error={form.formState.errors.reason}>
        <Textarea rows={3} maxLength={2000} {...form.register('reason')} />
      </FormField>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={reverse.isPending}>
          {t.cancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={reverse.isPending}>
          {t.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Сторно расхода: отрицательная запись с причиной; исходная запись не изменяется. */
export function ExpenseReverseDialog({
  expense,
  onClose,
}: {
  expense: ExpenseView | null;
  onClose: () => void;
}) {
  const t = useMessages().exp.reverse;
  return (
    <Dialog open={expense !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {expense ? <ReverseForm expense={expense} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}
