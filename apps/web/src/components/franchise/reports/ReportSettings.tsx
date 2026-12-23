import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type FranchiseReportSettingsView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '../franchise-utils';
import { parseReminderDays, reportKeys } from './report-utils';

interface Values {
  defaultMonthlyDueDay: string;
  revisionWorkingDays: string;
  hqAnswerWorkingDays: string;
  hqEscalationWorkingDays: string;
  reminderDaysBefore: string;
}

const toValues = (s: FranchiseReportSettingsView): Values => ({
  defaultMonthlyDueDay: String(s.defaultMonthlyDueDay),
  revisionWorkingDays: String(s.revisionWorkingDays),
  hqAnswerWorkingDays: String(s.hqAnswerWorkingDays),
  hqEscalationWorkingDays: String(s.hqEscalationWorkingDays),
  reminderDaysBefore: s.reminderDaysBefore.join(', '),
});

/** Сроки и SLA (franchise.reports.settings.manage). Значения по умолчанию приходят с сервера; изменение — только на новые сроки. */
export function ReportSettings() {
  const all = useMessages();
  const t = all.frr.settings;
  const { can, canNetwork } = useAuth();
  const canManage =
    can(PERMISSIONS.FRANCHISE_REPORTS_SETTINGS_MANAGE) &&
    canNetwork(PERMISSIONS.FRANCHISE_REPORTS_SETTINGS_MANAGE);
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: reportKeys.settings,
    queryFn: () => franchiseReportsApi.getSettings(),
  });
  const schema = useMemo(() => {
    const int = (min: number, max: number, msg: string) =>
      z
        .string()
        .trim()
        .refine((v) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max, msg);
    return z.object({
      defaultMonthlyDueDay: int(1, 28, t.errors.dueDay),
      revisionWorkingDays: int(1, 30, t.errors.days),
      hqAnswerWorkingDays: int(1, 30, t.errors.days),
      hqEscalationWorkingDays: int(1, 30, t.errors.days),
      reminderDaysBefore: z
        .string()
        .refine((v) => parseReminderDays(v) !== null, t.errors.reminders),
    });
  }, [t]);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: query.data ? toValues(query.data) : undefined,
  });
  useEffect(() => {
    if (query.data) form.reset(toValues(query.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data?.updatedAt]);
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseReportsApi.updateSettings({
        defaultMonthlyDueDay: Number(v.defaultMonthlyDueDay),
        revisionWorkingDays: Number(v.revisionWorkingDays),
        hqAnswerWorkingDays: Number(v.hqAnswerWorkingDays),
        hqEscalationWorkingDays: Number(v.hqEscalationWorkingDays),
        reminderDaysBefore: parseReminderDays(v.reminderDaysBefore) ?? [],
      }),
    onSuccess: (saved) => {
      toast.success(t.saved);
      qc.setQueryData(reportKeys.settings, saved);
    },
    onError: (e) => setError(actionErrorMessage(e, all.fr.common.saveFailed)),
  });
  if (query.isLoading) return <LoadingSkeleton variant="card" />;
  if (query.isError || !query.data)
    return (
      <ErrorState title={t.loadError} error={query.error} onRetry={() => void query.refetch()} />
    );
  const errors = form.formState.errors;
  const f = t.fields;
  return (
    <form
      noValidate
      className="surface max-w-2xl space-y-4 p-4 sm:p-5"
      aria-label={t.title}
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        mutation.mutate(v);
      })}
    >
      <p className="text-sm text-muted-foreground">{t.description}</p>
      <fieldset disabled={!canManage || mutation.isPending} className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={f.defaultMonthlyDueDay}
          error={errors.defaultMonthlyDueDay}
          description={f.defaultMonthlyDueDayHint}
          className="sm:col-span-2"
        >
          <Input inputMode="numeric" {...form.register('defaultMonthlyDueDay')} />
        </FormField>
        <FormField label={f.revisionWorkingDays} error={errors.revisionWorkingDays}>
          <Input inputMode="numeric" {...form.register('revisionWorkingDays')} />
        </FormField>
        <FormField label={f.hqAnswerWorkingDays} error={errors.hqAnswerWorkingDays}>
          <Input inputMode="numeric" {...form.register('hqAnswerWorkingDays')} />
        </FormField>
        <FormField label={f.hqEscalationWorkingDays} error={errors.hqEscalationWorkingDays}>
          <Input inputMode="numeric" {...form.register('hqEscalationWorkingDays')} />
        </FormField>
        <FormField
          label={f.reminderDaysBefore}
          error={errors.reminderDaysBefore}
          description={f.reminderDaysHint}
        >
          <Input autoComplete="off" {...form.register('reminderDaysBefore')} />
        </FormField>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {canManage ? (
          <Button type="submit" disabled={mutation.isPending} data-testid="report-settings-save">
            {mutation.isPending ? all.fr.common.saving : t.save}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{t.readOnly}</p>
        )}
        <span className="text-xs text-muted-foreground">
          {t.updatedAt(formatDateTime(query.data.updatedAt))}
        </span>
      </div>
    </form>
  );
}
