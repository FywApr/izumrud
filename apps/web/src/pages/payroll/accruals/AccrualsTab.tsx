import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { currentMonth } from '../settings/payroll-format';
import { MONTH_RE } from '../settings/payroll-validation';
import { ExportButton } from '../reports/ExportButton';
import { readAccrualFilters, statementsQuery } from '../reports/export-utils';
import { type PayrollRights } from './accruals-utils';
import { PeriodPanel } from './PeriodPanel';
import { StatementSheet } from './StatementSheet';
import { StatementsTable, type TableFilters } from './StatementsTable';

const ALL = '__all__';

/** Вкладка «Начисления»: период, действия утверждения, ведомости и боковая панель (ТЗ 2.3.11, 2.3.16, 2.3.17). */
export function AccrualsTab() {
  const pay = useMessages().pay;
  const mp = useMessages().payPay;
  const m = pay.acc;
  const { can } = useAuth();
  const rights: PayrollRights = {
    canRead: can(PERMISSIONS.PAYROLL_READ),
    canCalculate: can(PERMISSIONS.PAYROLL_CALCULATE),
    canApprove: can(PERMISSIONS.PAYROLL_APPROVE),
    canCorrect: can(PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE),
  };
  const anyRight = rights.canRead || rights.canCalculate || rights.canApprove || rights.canCorrect;
  const scopePermission = rights.canRead
    ? PERMISSIONS.PAYROLL_READ
    : rights.canCalculate
      ? PERMISSIONS.PAYROLL_CALCULATE
      : rights.canApprove
        ? PERMISSIONS.PAYROLL_APPROVE
        : PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE;
  const scope = useOrgScope(scopePermission);
  const [params, setParams] = useSearchParams();
  const organizationId = scope.organizationId;
  const monthParam = params.get('amonth') ?? '';
  const month = MONTH_RE.test(monthParam) ? monthParam : currentMonth();
  const statementId = params.get('statement');
  const filters: TableFilters = readAccrualFilters(params);
  const canExport = can(PERMISSIONS.PAYROLL_EXPORT);
  const set = useCallback(
    (patch: Record<string, string | undefined>, keepPage = false) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (!v || v === ALL) next.delete(k);
            else next.set(k, v);
          }
          if (!keepPage) next.delete('apage');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const openStatement = useCallback((id: string) => set({ statement: id }, true), [set]);
  const period = useQuery({
    queryKey: ['payroll-calc', 'period', organizationId, month],
    queryFn: () => payrollCalcApi.period(organizationId, month),
    enabled: !!organizationId && anyRight,
  });

  if (!anyRight) return <EmptyState title={m.noAccess} description={m.noAccessText} />;
  if (scope.branches.isPending) return <LoadingSkeleton variant="table" />;
  if (scope.branches.isError)
    return (
      <ErrorState
        description={toApiError(scope.branches.error).message}
        onRetry={() => void scope.branches.refetch()}
      />
    );
  if (!organizationId) return <EmptyState title={pay.noOrganization} />;
  const branches = (scope.branches.data ?? [])
    .filter((b) => b.organization.id === organizationId)
    .map((b) => ({ id: b.id, name: b.name }));
  const keyMap = {
    q: 'aq',
    branch: 'abranch',
    dept: 'adept',
    pos: 'apos',
    payType: 'apt',
    status: 'ast',
    page: 'apage',
    pageSize: 'apsize',
  } as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={pay.organization}
            value={organizationId}
            onChange={(v) => {
              scope.setOrganizationId(v);
              set({ abranch: undefined, statement: undefined });
            }}
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="acc-month">{m.period.month}</Label>
          <Input
            id="acc-month"
            type="month"
            value={month}
            max={currentMonth()}
            onChange={(e) =>
              MONTH_RE.test(e.target.value) && set({ amonth: e.target.value, statement: undefined })
            }
            className="h-12 rounded-xl"
          />
        </div>
      </div>
      {period.isPending ? <LoadingSkeleton variant="card" /> : null}
      {period.isError ? (
        <ErrorState
          title={m.period.loadFailed}
          description={toApiError(period.error).message}
          onRetry={() => void period.refetch()}
        />
      ) : null}
      {period.data ? (
        <>
          <PeriodPanel
            organizationId={organizationId}
            month={month}
            period={period.data}
            rights={rights}
            onOpenStatement={openStatement}
          />
          {canExport && period.data.currentRunId !== null ? (
            <div className="flex justify-end">
              <ExportButton
                month={month}
                kind="statements"
                query={statementsQuery(organizationId, filters)}
                label={mp.exportButton}
                ariaLabel={mp.exportButtonFor}
              />
            </div>
          ) : null}
          <StatementsTable
            organizationId={organizationId}
            month={month}
            hasRun={period.data.currentRunId !== null}
            branches={branches}
            filters={filters}
            onChange={(patch) => {
              const mapped: Record<string, string | undefined> = {};
              for (const [k, v] of Object.entries(patch))
                mapped[keyMap[k as keyof typeof keyMap]] = v;
              set(mapped, 'page' in patch);
            }}
            onReset={() =>
              set({
                aq: undefined,
                abranch: undefined,
                adept: undefined,
                apos: undefined,
                apt: undefined,
                ast: undefined,
              })
            }
            onOpen={openStatement}
          />
        </>
      ) : null}
      <StatementSheet
        id={statementId}
        organizationId={organizationId}
        rights={rights}
        onClose={() => set({ statement: undefined }, true)}
      />
    </div>
  );
}
