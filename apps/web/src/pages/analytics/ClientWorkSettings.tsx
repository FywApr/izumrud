import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import type { AnalyticsSettingsView } from '@izumrud/shared';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { analyticsApi } from '@/shared/api/analytics-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { isValidTarget } from './analytics-utils';

function SettingsForm({ data }: { data: AnalyticsSettingsView }) {
  const t = useMessages().an.clientWork.settings;
  const queryClient = useQueryClient();
  const [target, setTarget] = useState(data.retentionTargetPercent);
  const [low, setLow] = useState(data.lowAttendanceRiskEnabled);
  const [noMed, setNoMed] = useState(data.noMedicalClearanceRiskEnabled);
  const invalid = !isValidTarget(target);
  const save = useMutation({
    mutationFn: () =>
      analyticsApi.updateSettings(data.organizationId, {
        retentionTargetPercent: target.trim().replace(',', '.'),
        lowAttendanceRiskEnabled: low,
        noMedicalClearanceRiskEnabled: noMed,
      }),
    onSuccess: () => {
      toast.success(t.saved);
      void queryClient.invalidateQueries({ queryKey: ['analytics'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid) save.mutate();
      }}
    >
      <FormField
        label={t.target}
        description={t.targetHint}
        error={target !== '' && invalid ? t.targetInvalid : undefined}
      >
        <Input
          inputMode="decimal"
          className="max-w-40"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
      </FormField>
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <Checkbox
            id="an-risk-attendance"
            checked={low}
            onCheckedChange={(v) => setLow(v === true)}
          />
          <Label htmlFor="an-risk-attendance">{t.lowAttendance}</Label>
        </div>
        <div className="flex items-center gap-3">
          <Checkbox
            id="an-risk-medical"
            checked={noMed}
            onCheckedChange={(v) => setNoMed(v === true)}
          />
          <Label htmlFor="an-risk-medical">{t.noMedical}</Label>
        </div>
        <p className="text-xs text-muted-foreground">{t.flagsHint}</p>
      </div>
      <Button type="submit" disabled={invalid || save.isPending}>
        {t.save}
      </Button>
    </form>
  );
}

/** Настройки доступны только при client_work.configure (сервер проверяет право повторно). */
export function ClientWorkSettings({ organizationId }: { organizationId: string }) {
  const t = useMessages().an.clientWork.settings;
  const query = useQuery({
    queryKey: ['analytics', 'settings', organizationId],
    queryFn: () => analyticsApi.settings(organizationId),
  });
  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-label={t.title}>
      <header>
        <h2 className="text-base font-semibold">{t.title}</h2>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </header>
      {query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : query.error ? (
        <ErrorState
          variant={toApiError(query.error).status === 403 ? 'forbidden' : 'error'}
          description={toApiError(query.error).message}
          onRetry={() => void query.refetch()}
        />
      ) : query.data ? (
        <SettingsForm key={JSON.stringify(query.data)} data={query.data} />
      ) : null}
    </section>
  );
}
