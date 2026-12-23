import { FileInput } from '@/components/common/FileInput';
import { zodResolver } from '@hookform/resolvers/zod';
import { DateField } from '@/components/common/DateField';
import { MonthField } from '@/components/common/MonthField';
import { PERMISSIONS, type ConflictCandidate } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useBranchOptions } from '@/pages/employees/employee-queries';
import { toApiError } from '@/shared/api/errors';
import { expensesApi } from '@/shared/api/pnl-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { createExpenseSchema, type ExpenseFormValues } from './expense-schema';
import { NETWORK, actionErrorMessage, newKey } from './pnl-utils';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | undefined;
  /** Предзаполненный филиал (фильтр реестра). */
  defaultBranchId?: string;
}

interface DuplicateState {
  message: string;
  conflicts: ConflictCandidate[];
}

function ExpenseForm({
  organizationId,
  defaultBranchId,
  onClose,
}: {
  organizationId: string | undefined;
  defaultBranchId: string | undefined;
  onClose: () => void;
}) {
  const m = useMessages();
  const t = m.exp.create;
  const { can } = useAuth();
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const schema = useMemo(() => createExpenseSchema(m), [m]);
  const [requestKey, setRequestKey] = useState(newKey);
  const [duplicate, setDuplicate] = useState<DuplicateState | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      branchId: defaultBranchId ?? NETWORK,
      categoryId: '',
      period: today.slice(0, 7),
      expenseDate: today,
      amount: '',
      basis: '',
    },
  });
  const categories = useQuery({
    queryKey: ['expenses', 'categories', organizationId, false],
    queryFn: () => expensesApi.categories(organizationId, false),
  });
  const branchesQ = useBranchOptions(PERMISSIONS.EXPENSES_MANAGE);
  const branches = (branchesQ.data ?? []).filter(
    (b) => !organizationId || b.organization.id === organizationId,
  );
  const categoryId = useWatch({ control: form.control, name: 'categoryId' });
  const picked = categories.data?.find((c) => c.id === categoryId);
  const payrollBlocked = Boolean(picked?.isPayroll) && !can(PERMISSIONS.EXPENSES_PAYROLL_MANUAL);

  const save = useMutation({
    mutationFn: (v: { values: ExpenseFormValues; acknowledge: boolean }) =>
      expensesApi.create(
        {
          ...(organizationId ? { organizationId } : {}),
          ...(v.values.branchId !== NETWORK ? { branchId: v.values.branchId } : {}),
          categoryId: v.values.categoryId,
          period: v.values.period,
          expenseDate: v.values.expenseDate,
          amount: v.values.amount.replace(',', '.'),
          basis: v.values.basis.trim(),
          requestKey,
          ...(v.acknowledge ? { acknowledgeDuplicate: true } : {}),
        },
        v.values.file,
      ),
    onSuccess: (res) => {
      toast.success(res.warnings.length > 0 ? t.savedWarnings : t.saved);
      void qc.invalidateQueries({ queryKey: ['expenses'] });
      void qc.invalidateQueries({ queryKey: ['pnl'] });
      onClose();
    },
    onError: (e) => {
      const err = toApiError(e);
      if (err.status === 409 && err.code === 'POSSIBLE_DUPLICATE') {
        setDuplicate({ message: err.message, conflicts: err.conflicts ?? [] });
        return;
      }
      setServerError(actionErrorMessage(e, t.failed, m));
    },
  });

  const submit = (acknowledge: boolean) =>
    form.handleSubmit((values) => {
      setServerError(null);
      save.mutate({ values, acknowledge });
    })();

  return (
    <form
      noValidate
      className="space-y-4"
      aria-label={t.title}
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Controller
          control={form.control}
          name="branchId"
          render={({ field }) => (
            <FormField label={t.branch}>
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label={t.branch}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NETWORK}>{t.networkWide}</SelectItem>
                  {branches.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="categoryId"
          render={({ field, fieldState }) => (
            <FormField
              label={t.category}
              required
              {...(fieldState.error ? { error: fieldState.error } : {})}
            >
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label={t.category}>
                  <SelectValue placeholder={t.categoryPick} />
                </SelectTrigger>
                <SelectContent>
                  {(categories.data ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.isPayroll ? ` · ${m.exp.payroll}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="period"
          render={({ field, fieldState }) => (
            <FormField
              label={t.period}
              required
              {...(fieldState.error ? { error: fieldState.error } : {})}
            >
              <MonthField label={t.period} value={field.value} onChange={field.onChange} />
            </FormField>
          )}
        />
        <Controller
          control={form.control}
          name="expenseDate"
          render={({ field, fieldState }) => (
            <FormField
              label={t.expenseDate}
              required
              {...(fieldState.error ? { error: fieldState.error } : {})}
            >
              <DateField max={today} value={field.value} onChange={field.onChange} />
            </FormField>
          )}
        />
        <FormField label={t.amount} required error={form.formState.errors.amount}>
          <Input inputMode="decimal" autoComplete="off" {...form.register('amount')} />
        </FormField>
        <Controller
          control={form.control}
          name="file"
          render={({ field, fieldState }) => (
            <FormField
              label={t.file}
              required
              description={t.fileHint}
              {...(fieldState.error ? { error: fieldState.error } : {})}
            >
              <FileInput
                accept="application/pdf,image/jpeg,image/png,image/webp"
                name={field.name}
                onBlur={field.onBlur}
                onChange={(e) => field.onChange(e.target.files?.[0])}
              />
            </FormField>
          )}
        />
      </div>
      <FormField label={t.basis} required error={form.formState.errors.basis}>
        <Textarea rows={3} maxLength={2000} {...form.register('basis')} />
      </FormField>
      {picked?.isPayroll ? (
        <p role="note" className="text-sm text-muted-foreground">
          {payrollBlocked ? t.payrollNoRight : t.payrollNote}
        </p>
      ) : null}
      {duplicate ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4" aria-hidden />
            {t.duplicateTitle}
          </p>
          <p>{duplicate.message}</p>
          {duplicate.conflicts.length > 0 ? (
            <ul className="list-disc pl-5">
              {duplicate.conflicts.map((c) => (
                <li key={c.id}>{c.label}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={save.isPending}
              onClick={() => {
                setDuplicate(null);
                void submit(true);
              }}
            >
              {t.duplicateConfirm}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setDuplicate(null);
                setRequestKey(newKey());
              }}
            >
              {t.duplicateBack}
            </Button>
          </div>
        </div>
      ) : null}
      {serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          {t.cancel}
        </Button>
        <Button type="submit" disabled={save.isPending || payrollBlocked || duplicate !== null}>
          {t.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** «Добавить расход»: файл-основание обязателен; зарплатная статья — по отдельному праву. */
export function ExpenseCreateDialog({
  open,
  onOpenChange,
  organizationId,
  defaultBranchId,
}: Props) {
  const t = useMessages().exp.create;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {open ? (
          <ExpenseForm
            organizationId={organizationId}
            defaultBranchId={defaultBranchId}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
