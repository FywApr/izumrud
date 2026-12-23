import { PERMISSIONS, type EmployeeHrSettingsView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

function HrForm({ data }: { data: EmployeeHrSettingsView }) {
  const m = useMessages().emp.settings;
  const { can } = useAuth();
  const canConfigure = can(PERMISSIONS.EMPLOYEES_CONFIGURE);
  const queryClient = useQueryClient();
  const [days, setDays] = useState(String(data.documentExpiringDays));
  const n = Number(days);
  const invalid = !/^\d+$/.test(days) || n < 1 || n > 365;
  const save = useMutation({
    mutationFn: () =>
      employeesApi.updateHrSettings({
        documentExpiringDays: n,
        organizationId: data.organizationId,
      }),
    onSuccess: () => {
      toast.success(m.saved);
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <section className="surface max-w-xl space-y-4 p-4 sm:p-5" aria-label={m.hrTitle}>
      <header>
        <h2 className="text-base font-semibold">{m.hrTitle}</h2>
        <p className="text-sm text-muted-foreground">{m.hrDescription}</p>
      </header>
      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid && canConfigure) save.mutate();
        }}
      >
        <FormField
          label={m.expiringDays}
          description={m.expiringHint}
          error={days !== '' && invalid ? m.daysInvalid : undefined}
        >
          <Input
            inputMode="numeric"
            disabled={!canConfigure}
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </FormField>
        {data.isDefault ? <p className="text-xs text-muted-foreground">{m.isDefault}</p> : null}
        {canConfigure ? (
          <Button type="submit" disabled={invalid || save.isPending}>
            {m.save}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{m.readOnly}</p>
        )}
      </form>
    </section>
  );
}

/** Порог «документ истекает» (Q-HR-02): 1–365 дней, по умолчанию 30. */
export function HrSettingsPage() {
  const scope = useOrganizationScope(PERMISSIONS.EMPLOYEES_READ);
  const query = useQuery({
    queryKey: ['employees', 'hr-settings', scope.organizationParam ?? null],
    queryFn: () => employeesApi.hrSettings(scope.organizationParam),
    enabled: !scope.isLoading,
  });
  const body =
    query.isLoading || scope.isLoading ? (
      <LoadingSkeleton variant="card" />
    ) : query.error || !query.data ? (
      <ErrorState description={query.error?.message} onRetry={() => void query.refetch()} />
    ) : (
      <HrForm
        key={`${query.data.organizationId}:${query.data.documentExpiringDays}`}
        data={query.data}
      />
    );
  return (
    <div className="space-y-4">
      <OrganizationSelect scope={scope} />
      {body}
    </div>
  );
}
