import { PERMISSIONS, type RiskSettingsView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { riskSettingsApi, type RiskSettingsInput } from '@/shared/api/care-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

type Key = keyof RiskSettingsInput;

interface FieldDef {
  key: Key;
  min: number;
  max: number;
  nullable: boolean;
}

const FIELDS: FieldDef[] = [
  { key: 'attendanceThresholdPercent', min: 1, max: 100, nullable: false },
  { key: 'attendanceWindowDays', min: 1, max: 365, nullable: false },
  { key: 'unpaidCheckDayOfMonth', min: 1, max: 28, nullable: false },
  { key: 'clearanceExpiringDays', min: 1, max: 90, nullable: false },
  { key: 'consecutiveAbsences', min: 1, max: 50, nullable: true },
  { key: 'noAttendanceDays', min: 1, max: 365, nullable: true },
  { key: 'paymentDueDay', min: 1, max: 28, nullable: true },
  { key: 'debtOverdueDay', min: 1, max: 28, nullable: true },
  { key: 'criticalDebtDay', min: 1, max: 28, nullable: true },
];
const MAIN: Key[] = [
  'consecutiveAbsences',
  'noAttendanceDays',
  'attendanceThresholdPercent',
  'attendanceWindowDays',
  'unpaidCheckDayOfMonth',
  'clearanceExpiringDays',
];
const DEBT_DATES: Key[] = ['paymentDueDay', 'debtOverdueDay', 'criticalDebtDay'];

type Values = Record<Key, string>;

function toValues(s: RiskSettingsView): Values {
  return Object.fromEntries(
    FIELDS.map((f) => [f.key, s[f.key] === null ? '' : String(s[f.key])]),
  ) as Values;
}

function validate(def: FieldDef, raw: string): 'range' | null {
  if (raw.trim() === '') return def.nullable ? null : 'range';
  const n = Number(raw);
  return Number.isInteger(n) && n >= def.min && n <= def.max ? null : 'range';
}

function RiskForm({
  organizationId,
  settings,
  canEdit,
}: {
  organizationId: string;
  settings: RiskSettingsView;
  canEdit: boolean;
}) {
  const m = useMessages().care.riskSettings;
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(() => toValues(settings));
  const errors = Object.fromEntries(
    FIELDS.map((f) => [f.key, validate(f, values[f.key])]),
  ) as Record<Key, 'range' | null>;
  const hasErrors = Object.values(errors).some(Boolean);
  const mutation = useMutation({
    mutationFn: () =>
      riskSettingsApi.update(
        organizationId,
        Object.fromEntries(
          FIELDS.map((f) => [f.key, values[f.key].trim() === '' ? null : Number(values[f.key])]),
        ) as unknown as RiskSettingsInput,
      ),
    onSuccess: (updated) => {
      toast.success(m.saved);
      queryClient.setQueryData(['risk-settings', organizationId], updated);
      setValues(toValues(updated));
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const labels = m as unknown as Record<string, string>;
  const renderField = (key: Key) => {
    const def = FIELDS.find((f) => f.key === key)!;
    const id = `risk-${key}`;
    return (
      <div key={key} className="space-y-1.5">
        <Label htmlFor={id}>{labels[key]}</Label>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={def.min}
          max={def.max}
          disabled={!canEdit}
          value={values[key]}
          aria-invalid={Boolean(errors[key])}
          aria-describedby={`${id}-hint`}
          onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
        />
        <p
          id={`${id}-hint`}
          role={errors[key] ? 'alert' : undefined}
          className={errors[key] ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        >
          {errors[key]
            ? m.range(def.min, def.max)
            : def.nullable
              ? m.emptyOff
              : m.range(def.min, def.max)}
        </p>
      </div>
    );
  };
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!hasErrors && canEdit) mutation.mutate();
      }}
    >
      <div className="surface grid gap-4 p-4 sm:grid-cols-2 sm:p-5">{MAIN.map(renderField)}</div>
      <fieldset className="surface space-y-3 p-4 sm:p-5">
        <legend className="px-1 text-sm font-semibold">{m.notAppliedTitle}</legend>
        <p
          className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800"
          role="note"
          data-testid="risk-not-applied"
        >
          <strong>{m.notAppliedBadge}.</strong> {settings.notAppliedMessage}
        </p>
        <div className="grid gap-4 sm:grid-cols-3">{DEBT_DATES.map(renderField)}</div>
      </fieldset>
      {canEdit ? (
        <Button type="submit" disabled={hasErrors || mutation.isPending}>
          {m.save}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">{m.readOnly}</p>
      )}
    </form>
  );
}

/** Пороги зоны риска организации (Замечания 30.11, 1.7). Пустой порог — правило выключено. */
export function RiskSettingsPage() {
  const m = useMessages().care.riskSettings;
  const { can } = useAuth();
  const scope = useOrgScope(PERMISSIONS.CHILDREN_READ);
  const settings = useQuery<RiskSettingsView, ApiError>({
    queryKey: ['risk-settings', scope.organizationId],
    queryFn: () => riskSettingsApi.get(scope.organizationId),
    enabled: Boolean(scope.organizationId),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {scope.branches.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {scope.branches.isError ? <ErrorState onRetry={() => void scope.branches.refetch()} /> : null}
      {scope.branches.data && scope.organizations.length === 0 ? (
        <EmptyState title={m.noOrganizations} />
      ) : null}
      {scope.organizations.length > 1 ? (
        <div className="max-w-sm space-y-1.5">
          <Label>{m.organization}</Label>
          <Select value={scope.organizationId} onValueChange={scope.setOrganizationId}>
            <SelectTrigger className="w-full" aria-label={m.organization}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scope.organizations.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {settings.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {settings.isError ? (
        <ErrorState
          title={m.loadError}
          requestId={settings.error.requestId}
          onRetry={() => void settings.refetch()}
        />
      ) : null}
      {settings.data ? (
        <RiskForm
          key={`${scope.organizationId}:${settings.dataUpdatedAt}`}
          organizationId={scope.organizationId}
          settings={settings.data}
          canEdit={can(PERMISSIONS.CLIENT_WORK_CONFIGURE)}
        />
      ) : null}
    </div>
  );
}
