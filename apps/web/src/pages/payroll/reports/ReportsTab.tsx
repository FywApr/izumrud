import { PAY_TYPE_LABELS, PERMISSIONS, type PayType } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { FileLock2 } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { currentMonth } from '../settings/payroll-format';
import { MONTH_RE } from '../settings/payroll-validation';
import { ExportButton } from './ExportButton';
import { readAccrualFilters, readAccrualMonth, statementsQuery } from './export-utils';

/** Вкладка «Отчёты» (ТЗ 2.3.16): Excel-выгрузки ведомостей (с фильтрами «Начислений») и реестра выплат. */
export function ReportsTab() {
  const pay = useMessages().pay;
  const m = useMessages().payPay.reports;
  const { can } = useAuth();
  const canExport = can(PERMISSIONS.PAYROLL_EXPORT);
  const canRead = can(PERMISSIONS.PAYROLL_READ);
  const scope = useOrgScope(PERMISSIONS.PAYROLL_EXPORT);
  const [params, setParams] = useSearchParams();
  const month = readAccrualMonth(params);
  const filters = readAccrualFilters(params);
  const organizationId = scope.organizationId;
  const query = statementsQuery(organizationId, filters);
  const departments = useQuery({
    queryKey: ['departments', 'all'],
    queryFn: () => employeesApi.departments(),
    enabled: canExport && !!query.departmentId,
  });
  const positions = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => employeesApi.positions(),
    enabled: canExport && !!query.positionId,
  });

  if (!canExport) return <EmptyState icon={FileLock2} title={m.noExport} />;
  if (scope.branches.isPending) return <LoadingSkeleton variant="card" />;
  if (scope.branches.isError)
    return (
      <ErrorState
        description={toApiError(scope.branches.error).message}
        onRetry={() => void scope.branches.refetch()}
      />
    );
  if (!organizationId) return <EmptyState title={pay.noOrganization} />;

  const branchName = (scope.branches.data ?? []).find((b) => b.id === query.branchId)?.name;
  const accF = pay.acc.filters;
  const applied: { key: string; label: string; value: string }[] = [];
  if (query.search)
    applied.push({ key: 'search', label: m.filterLabels.search, value: query.search });
  if (query.branchId)
    applied.push({ key: 'branch', label: m.filterLabels.branchId, value: branchName ?? '…' });
  if (query.departmentId)
    applied.push({
      key: 'dept',
      label: m.filterLabels.departmentId,
      value: departments.data?.find((d) => d.id === query.departmentId)?.name ?? '…',
    });
  if (query.positionId)
    applied.push({
      key: 'pos',
      label: m.filterLabels.positionId,
      value: positions.data?.find((p) => p.id === query.positionId)?.name ?? '…',
    });
  if (query.payType)
    applied.push({
      key: 'payType',
      label: m.filterLabels.payType,
      value: PAY_TYPE_LABELS[query.payType as PayType],
    });
  if (query.status)
    applied.push({
      key: 'status',
      label: m.filterLabels.status,
      value: query.status === 'UNRESOLVED' ? accF.unresolved : accF.ok,
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={pay.organization}
            value={organizationId}
            onChange={(v) => scope.setOrganizationId(v)}
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="reports-month">{pay.acc.period.month}</Label>
          <Input
            id="reports-month"
            type="month"
            value={month}
            max={currentMonth()}
            onChange={(e) =>
              MONTH_RE.test(e.target.value) &&
              setParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  next.set('amonth', e.target.value);
                  return next;
                },
                { replace: true },
              )
            }
            className="h-12 rounded-xl"
          />
        </div>
      </div>
      <div>
        <h2 className="text-base font-semibold">{m.title}</h2>
        <p className="text-sm text-muted-foreground">{m.description}</p>
      </div>
      {!canRead ? (
        <p
          role="note"
          className="rounded-lg border bg-muted/30 p-3 text-sm"
          data-testid="amounts-omitted"
        >
          {m.amountsOmitted}
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <section
          aria-labelledby="report-statements"
          className="flex flex-col gap-3 rounded-xl border bg-card p-4"
        >
          <h3 id="report-statements" className="font-medium">
            {m.statements}
          </h3>
          <p className="text-sm text-muted-foreground">{m.statementsText}</p>
          <div className="text-sm" data-testid="export-filters">
            <span className="text-muted-foreground">{m.activeFilters}: </span>
            {applied.length === 0 ? (
              m.noFilters
            ) : (
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {applied.map((a) => (
                  <li key={a.key} className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs">
                    {a.label}: <span className="break-all">{a.value}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="mt-auto">
            <ExportButton
              month={month}
              kind="statements"
              query={query}
              label={m.download}
              ariaLabel={`${m.statements}: ${m.download}`}
              variant="default"
            />
          </div>
        </section>
        <section
          aria-labelledby="report-payouts"
          className="flex flex-col gap-3 rounded-xl border bg-card p-4"
        >
          <h3 id="report-payouts" className="font-medium">
            {m.payouts}
          </h3>
          <p className="text-sm text-muted-foreground">{m.payoutsText}</p>
          {!canRead ? <p className="text-sm text-muted-foreground">{m.payoutsNeedsRead}</p> : null}
          <div className="mt-auto">
            {canRead ? (
              <ExportButton
                month={month}
                kind="payouts"
                query={{ organizationId }}
                label={m.download}
                ariaLabel={`${m.payouts}: ${m.download}`}
                variant="default"
              />
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
