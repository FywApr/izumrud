import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type ClientCareSettingsView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useId } from 'react';
import { Controller, useForm, useWatch, type Control } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError, type ApiError } from '@/shared/api/errors';
import {
  myBaseApi,
  myBaseKeys,
  type ClientCareSettingsInput,
  type ClientWorkRunResult,
} from '@/shared/api/my-base-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages, type Messages } from '@/shared/i18n';
import { fill } from './my-base-logic';

/** Диапазоны — как в контракте `ClientCareSettingsDto` (сервер проверяет повторно). */
const RANGES = {
  day3Day: [1, 7],
  week2Day: [8, 14],
  beforeRenewalDays: [1, 60],
  paymentReminderDays: [1, 15],
  npsPositiveThreshold: [0, 10],
} as const;
type NumKey = keyof typeof RANGES;

function schema(m: Messages['mb']['settings']) {
  const int = (key: NumKey) => {
    const [min, max] = RANGES[key];
    return z
      .string()
      .trim()
      .refine((v) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max, {
        message: fill(m.rangeError, { min, max }),
      });
  };
  return z
    .object({
      day3Enabled: z.boolean(),
      day3Day: int('day3Day'),
      week2Enabled: z.boolean(),
      week2Day: int('week2Day'),
      beforeRenewalEnabled: z.boolean(),
      beforeRenewalDays: int('beforeRenewalDays'),
      paymentReminderEnabled: z.boolean(),
      paymentReminderDays: int('paymentReminderDays'),
      quarterlyEnabled: z.boolean(),
      npsEnabled: z.boolean(),
      npsPositiveThreshold: z.string().trim(),
    })
    .superRefine((v, ctx) => {
      if (!v.npsEnabled) return;
      const [min, max] = RANGES.npsPositiveThreshold;
      const n = v.npsPositiveThreshold;
      if (!/^\d+$/.test(n) || Number(n) < min || Number(n) > max)
        ctx.addIssue({
          code: 'custom',
          path: ['npsPositiveThreshold'],
          message: fill(m.rangeError, { min, max }),
        });
    });
}
type Values = z.input<ReturnType<typeof schema>>;

function toValues(s: ClientCareSettingsView): Values {
  return {
    day3Enabled: s.day3Enabled,
    day3Day: String(s.day3Day),
    week2Enabled: s.week2Enabled,
    week2Day: String(s.week2Day),
    beforeRenewalEnabled: s.beforeRenewalEnabled,
    beforeRenewalDays: String(s.beforeRenewalDays),
    paymentReminderEnabled: s.paymentReminderEnabled,
    paymentReminderDays: String(s.paymentReminderDays),
    quarterlyEnabled: s.quarterlyEnabled,
    npsEnabled: s.npsPositiveThreshold !== null,
    npsPositiveThreshold: s.npsPositiveThreshold === null ? '9' : String(s.npsPositiveThreshold),
  };
}

function toInput(v: Values): ClientCareSettingsInput {
  return {
    day3Enabled: v.day3Enabled,
    day3Day: Number(v.day3Day),
    week2Enabled: v.week2Enabled,
    week2Day: Number(v.week2Day),
    beforeRenewalEnabled: v.beforeRenewalEnabled,
    beforeRenewalDays: Number(v.beforeRenewalDays),
    paymentReminderEnabled: v.paymentReminderEnabled,
    paymentReminderDays: Number(v.paymentReminderDays),
    quarterlyEnabled: v.quarterlyEnabled,
    npsPositiveThreshold: v.npsEnabled ? Number(v.npsPositiveThreshold) : null,
  };
}

type BoolKey =
  | 'day3Enabled'
  | 'week2Enabled'
  | 'beforeRenewalEnabled'
  | 'paymentReminderEnabled'
  | 'quarterlyEnabled'
  | 'npsEnabled';

function Toggle({
  control,
  name,
  label,
  disabled,
}: {
  control: Control<Values>;
  name: BoolKey;
  label: string;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={field.value}
            disabled={disabled}
            onCheckedChange={(c) => field.onChange(c === true)}
          />
          <Label htmlFor={id} className="font-normal">
            {label}
          </Label>
        </div>
      )}
    />
  );
}

function ScenarioBlock({
  title,
  hint,
  toggle,
  field,
  range,
}: {
  title: string;
  hint: string;
  toggle: React.ReactNode;
  field?: React.ReactNode;
  range?: string;
}) {
  return (
    <fieldset className="surface min-w-0 space-y-2 p-4">
      <legend className="float-left w-full text-sm font-semibold">{title}</legend>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {toggle}
      {field ? (
        <div className="max-w-48">
          {field}
          {range ? <p className="mt-1 text-xs text-muted-foreground">{range}</p> : null}
        </div>
      ) : null}
    </fieldset>
  );
}

function SettingsForm({
  organizationId,
  settings,
  canEdit,
}: {
  organizationId: string;
  settings: ClientCareSettingsView;
  canEdit: boolean;
}) {
  const m = useMessages().mb.settings;
  const queryClient = useQueryClient();
  const form = useForm<Values>({
    resolver: zodResolver(schema(m)),
    defaultValues: toValues(settings),
  });
  const flags = useWatch({ control: form.control });
  const mutation = useMutation<ClientCareSettingsView, ApiError, Values>({
    mutationFn: (v) => myBaseApi.updateCareSettings(organizationId, toInput(v)),
    onSuccess: (updated) => {
      queryClient.setQueryData(myBaseKeys.careSettings(organizationId), updated);
      form.reset(toValues(updated));
      toast.success(m.saved);
    },
    onError: (e) => toast.error(e.message),
  });
  const errors = form.formState.errors;
  const off = !canEdit;
  const numberInput = (key: NumKey, label: string, enabledKey: BoolKey) => {
    const [min, max] = RANGES[key];
    return (
      <FormField label={label} error={errors[key]}>
        <Input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          disabled={off || !flags[enabledKey]}
          {...form.register(key)}
        />
      </FormField>
    );
  };
  const range = (key: NumKey) => fill(m.range, { min: RANGES[key][0], max: RANGES[key][1] });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit((v) => canEdit && mutation.mutate(v))}
      data-testid="care-settings-form"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <ScenarioBlock
          title={m.day3}
          hint={m.day3Hint}
          toggle={
            <Toggle control={form.control} name="day3Enabled" label={m.enabled} disabled={off} />
          }
          field={numberInput('day3Day', m.day3Field, 'day3Enabled')}
          range={range('day3Day')}
        />
        <ScenarioBlock
          title={m.week2}
          hint={m.week2Hint}
          toggle={
            <Toggle control={form.control} name="week2Enabled" label={m.enabled} disabled={off} />
          }
          field={numberInput('week2Day', m.week2Field, 'week2Enabled')}
          range={range('week2Day')}
        />
        <ScenarioBlock
          title={m.beforeRenewal}
          hint={m.beforeRenewalHint}
          toggle={
            <Toggle
              control={form.control}
              name="beforeRenewalEnabled"
              label={m.enabled}
              disabled={off}
            />
          }
          field={numberInput('beforeRenewalDays', m.beforeRenewalField, 'beforeRenewalEnabled')}
          range={range('beforeRenewalDays')}
        />
        <ScenarioBlock
          title={m.paymentReminder}
          hint={m.paymentReminderHint}
          toggle={
            <Toggle
              control={form.control}
              name="paymentReminderEnabled"
              label={m.enabled}
              disabled={off}
            />
          }
          field={numberInput(
            'paymentReminderDays',
            m.paymentReminderField,
            'paymentReminderEnabled',
          )}
          range={range('paymentReminderDays')}
        />
        <ScenarioBlock
          title={m.quarterly}
          hint={m.quarterlyHint}
          toggle={
            <Toggle
              control={form.control}
              name="quarterlyEnabled"
              label={m.enabled}
              disabled={off}
            />
          }
        />
        <ScenarioBlock
          title={m.npsThreshold}
          hint={m.npsThresholdHint}
          toggle={
            <Toggle control={form.control} name="npsEnabled" label={m.npsEnabled} disabled={off} />
          }
          field={numberInput('npsPositiveThreshold', m.npsField, 'npsEnabled')}
          range={range('npsPositiveThreshold')}
        />
      </div>
      {canEdit ? (
        <Button type="submit" disabled={mutation.isPending || !form.formState.isDirty}>
          {m.save}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">{m.readOnly}</p>
      )}
    </form>
  );
}

function RunEvents({ organizationId }: { organizationId: string }) {
  const m = useMessages().mb.settings.run;
  const queryClient = useQueryClient();
  const mutation = useMutation<ClientWorkRunResult, ApiError>({
    mutationFn: () => myBaseApi.runEvents(organizationId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: myBaseKeys.all }),
  });
  const r = mutation.data;
  const events = r ? Object.values(r.created).reduce((sum, n) => sum + (n ?? 0), 0) : 0;
  return (
    <section className="surface space-y-3 p-4 sm:p-5" aria-labelledby="care-run-title">
      <h2 id="care-run-title" className="text-base font-semibold">
        {m.title}
      </h2>
      <p className="text-sm text-muted-foreground">{m.description}</p>
      <Button
        type="button"
        variant="outline"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
      >
        <RefreshCw aria-hidden className={mutation.isPending ? 'animate-spin' : undefined} />
        {mutation.isPending ? m.running : m.action}
      </Button>
      {r ? (
        <p role="status" className="text-sm" data-testid="care-run-result">
          {events + r.tasksCreated + r.followUps === 0
            ? m.none
            : fill(m.result, { events, tasks: r.tasksCreated, followUps: r.followUps })}
        </p>
      ) : null}
      {mutation.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {mutation.error.message}
        </p>
      ) : null}
    </section>
  );
}

/** Настройки плановой заботы организации (ТЗ 2.4.2; значения по умолчанию — Q-ADM-07…09). */
export function CareSettingsPage() {
  const messages = useMessages();
  const m = messages.mb.settings;
  const { can } = useAuth();
  const canEdit = can(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const scope = useOrgScope(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const settings = useQuery<ClientCareSettingsView, ApiError>({
    queryKey: myBaseKeys.careSettings(scope.organizationId),
    queryFn: () => myBaseApi.careSettings(scope.organizationId),
    enabled: Boolean(scope.organizationId),
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title={m.title}
        description={m.subtitle}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/my-base">
              <ArrowLeft aria-hidden />
              {m.back}
            </Link>
          </Button>
        }
      />
      <p
        role="note"
        className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800"
        data-testid="care-settings-proposal"
      >
        {m.proposal}
      </p>
      {scope.branches.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {scope.branches.isError ? <ErrorState onRetry={() => void scope.branches.refetch()} /> : null}
      {scope.branches.data && scope.organizations.length === 0 ? (
        <EmptyState title={messages.mb.noOrganizations} />
      ) : null}
      {scope.organizations.length > 1 ? (
        <FilterSelect
          label={messages.mb.organization}
          value={scope.organizationId}
          onChange={scope.setOrganizationId}
          options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
        />
      ) : null}
      {settings.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {settings.isError ? (
        <ErrorState
          variant={settings.error.status === 403 ? 'forbidden' : 'error'}
          description={toApiError(settings.error).message}
          onRetry={() => void settings.refetch()}
        />
      ) : null}
      {settings.data ? (
        <>
          <SettingsForm
            key={scope.organizationId}
            organizationId={scope.organizationId}
            settings={settings.data}
            canEdit={canEdit}
          />
          {canEdit ? <RunEvents organizationId={scope.organizationId} /> : null}
        </>
      ) : null}
    </div>
  );
}
