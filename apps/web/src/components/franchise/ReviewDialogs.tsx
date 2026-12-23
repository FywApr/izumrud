import { zodResolver } from '@hookform/resolvers/zod';
import type { FranchiseRegistrationView } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from './franchise-utils';

interface DialogProps {
  registrationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (reg: FranchiseRegistrationView) => void;
}

/** Подтверждение заявки: требуется отметка «документы проверены» (ТЗ 2.5.9). */
export function ApproveDialog({ registrationId, open, onOpenChange, onDone }: DialogProps) {
  const m = useMessages().fr;
  const t = m.wizard.approveDialog;
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({
    documentsChecked: z.boolean().refine((v) => v, t.checkedRequired),
    comment: z.string().trim().max(2000),
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { documentsChecked: false, comment: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseApi.approve(registrationId, {
        documentsChecked: v.documentsChecked,
        ...(v.comment ? { comment: v.comment } : {}),
      }),
    onSuccess: onDone,
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  const err = form.formState.errors.documentsChecked;
  return (
    <Dialog open={open} onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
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
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Controller
                control={form.control}
                name="documentsChecked"
                render={({ field }) => (
                  <Checkbox
                    id="approve-checked"
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                    aria-invalid={err ? true : undefined}
                    aria-describedby={err ? 'approve-checked-error' : undefined}
                  />
                )}
              />
              <Label htmlFor="approve-checked">{t.checked}</Label>
            </div>
            {err ? (
              <p
                id="approve-checked-error"
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {err.message}
              </p>
            ) : null}
          </div>
          <FormField label={t.comment} error={form.formState.errors.comment}>
            <Textarea rows={3} {...form.register('comment')} />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {m.common.close}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="approve-confirm">
              {t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Отклонение заявки с обязательной причиной; решение конечное. */
export function RejectDialog({ registrationId, open, onOpenChange, onDone }: DialogProps) {
  const m = useMessages().fr;
  const t = m.wizard.rejectDialog;
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ reason: z.string().trim().min(1, m.common.reasonRequired).max(2000) });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { reason: '' } });
  const mutation = useMutation({
    mutationFn: (v: Values) => franchiseApi.reject(registrationId, { reason: v.reason }),
    onSuccess: onDone,
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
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
          <FormField label={m.common.reason} required error={form.formState.errors.reason}>
            <Textarea rows={4} {...form.register('reason')} />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {m.common.close}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={mutation.isPending}
              data-testid="reject-confirm"
            >
              {t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
