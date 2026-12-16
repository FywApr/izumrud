import { KPI_CODES, KPI_LABELS, type KpiCode } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ManagerPicker, type PickedEmployee } from '@/pages/employees/ManagerPicker';
import { toApiError } from '@/shared/api/errors';
import { payrollApi } from '@/shared/api/payroll-api';
import { useMessages } from '@/shared/i18n';
import { MonthField, ReadOnlyNotice, ServerError } from './payroll-ui';
import { currentMonth, usePayrollRights } from './payroll-format';
import { decimalError, MONTH_RE, normalizeDecimal } from './payroll-validation';

/** Планы KPI сотрудника по месяцам (PUT kpi-plans). Факты считаются при расчёте периода. */
export function KpiPlansPanel() {
  const m = useMessages().pay;
  const t = m.kpiPlans;
  const { canManage } = usePayrollRights();
  const [employee, setEmployee] = useState<PickedEmployee | null>(null);
  const [month, setMonth] = useState(currentMonth());
  const valid = MONTH_RE.test(month);
  const plans = useQuery({
    queryKey: ['payroll', 'kpi-plans', employee?.id, month],
    queryFn: () => payrollApi.kpiPlans(employee!.id, month),
    enabled: Boolean(employee) && valid,
  });
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t.hint}</p>
      {!canManage ? <ReadOnlyNotice /> : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sm:col-span-1 lg:col-span-2">
          <ManagerPicker value={employee} onChange={setEmployee} label={t.pickEmployee} />
        </div>
        <MonthField label={m.common.month} value={month} onChange={setMonth} />
      </div>
      {!employee ? (
        <EmptyState title={t.needEmployee} />
      ) : plans.isPending ? (
        <LoadingSkeleton variant="table" />
      ) : plans.isError ? (
        <ErrorState
          description={toApiError(plans.error).message}
          requestId={toApiError(plans.error).requestId}
          onRetry={() => void plans.refetch()}
        />
      ) : (
        <div className="surface overflow-x-auto" data-testid="kpi-plans">
          <Table>
            <caption className="sr-only">
              {t.title}: {employee.label}
            </caption>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead>{t.columns.kpi}</TableHead>
                <TableHead>{t.columns.plan}</TableHead>
                <TableHead>
                  <span className="sr-only">{t.columns.action}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {KPI_CODES.map((k) => (
                <PlanRow
                  key={`${employee.id}-${month}-${k}`}
                  employeeId={employee.id}
                  month={month}
                  kpi={k}
                  current={plans.data.find((p) => p.kpi === k)?.plan}
                  canManage={canManage}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <section aria-labelledby="facts-title" className="space-y-2">
        <h3 id="facts-title" className="text-sm font-semibold">
          {t.factsTitle}
        </h3>
        <p className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
          {t.factsText}{' '}
          <Link
            className="text-primary underline-offset-2 hover:underline"
            to={`/payroll?tab=accruals${valid ? `&amonth=${month}` : ''}`}
          >
            {t.factsLink}
          </Link>
        </p>
      </section>
    </div>
  );
}

function PlanRow({
  employeeId,
  month,
  kpi,
  current,
  canManage,
}: {
  employeeId: string;
  month: string;
  kpi: KpiCode;
  current: string | undefined;
  canManage: boolean;
}) {
  const m = useMessages().pay;
  const t = m.kpiPlans;
  const queryClient = useQueryClient();
  const [value, setValue] = useState(current ?? '');
  const error = decimalError(value, 'plan', m.validation, true);
  const mutation = useMutation({
    mutationFn: () =>
      payrollApi.setKpiPlan({ employeeId, month, kpi, plan: normalizeDecimal(value) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'kpi-plans'] });
      toast.success(m.common.saved);
    },
  });
  const unchanged = current !== undefined && normalizeDecimal(value) === current;
  return (
    <TableRow>
      <TableCell className="font-medium">{KPI_LABELS[kpi]}</TableCell>
      <TableCell className="min-w-40">
        <Input
          aria-label={t.planFor(KPI_LABELS[kpi])}
          aria-invalid={value !== '' && error ? true : undefined}
          inputMode="decimal"
          autoComplete="off"
          placeholder={current === undefined ? t.notSet : undefined}
          value={value}
          disabled={!canManage}
          onChange={(e) => {
            setValue(e.target.value);
            mutation.reset();
          }}
        />
        {value !== '' && error ? (
          <p role="alert" className="mt-1 text-xs font-medium text-destructive">
            {error}
          </p>
        ) : null}
        {mutation.isError ? <ServerError error={mutation.error} /> : null}
      </TableCell>
      <TableCell className="text-right">
        {canManage ? (
          <Button
            size="sm"
            aria-label={t.saveFor(KPI_LABELS[kpi])}
            disabled={Boolean(error) || unchanged || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.common.save}
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
