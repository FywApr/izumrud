import {
  EMPLOYEE_CATEGORIES,
  PERMISSIONS,
  type EmployeeAnalyticsRow,
  type EmployeeCategory,
  type EmployeeCategoryTab,
  type KpiCell,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { CellValue } from '@/components/analytics-dashboard/CellValue';
import { DashboardFilters } from '@/components/analytics-dashboard/DashboardFilters';
import { QueryBoundary } from '@/components/analytics-dashboard/QueryBoundary';
import { ScrollTable } from '@/components/analytics-dashboard/ScrollTable';
import { StatusText } from '@/components/analytics-dashboard/StatusText';
import { fill } from '@/components/analytics-dashboard/kpi-format';
import { useDashboardScope } from '@/components/analytics-dashboard/use-dashboard-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList } from '@/components/common/ResponsiveTabs';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';

function CategoryTable({ tab }: { tab: EmployeeCategoryTab }) {
  const t = useMessages().ad.employees;
  const { can } = useAuth();
  const canOpen = can(PERMISSIONS.EMPLOYEES_READ);
  const withClientMetrics = tab.category === 'COACH' || tab.category === 'ADMINISTRATOR';
  const withSales = tab.category === 'MOP';
  if (tab.rows.length === 0) return <EmptyState title={t.empty} />;
  const name = (r: EmployeeAnalyticsRow) =>
    canOpen ? (
      <Link
        className="text-primary hover:underline"
        to={`/employees/${r.employeeId}`}
        aria-label={fill(t.openEmployee, { name: r.fullName })}
      >
        {r.fullName}
      </Link>
    ) : (
      r.fullName
    );
  return (
    <ScrollTable label={tab.label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t.number}</TableHead>
          <TableHead scope="col">{t.name}</TableHead>
          <TableHead scope="col">{t.branch}</TableHead>
          <TableHead scope="col">{t.position}</TableHead>
          <TableHead scope="col">{t.status}</TableHead>
          {withClientMetrics ? (
            <>
              <TableHead scope="col">{t.renewal}</TableHead>
              <TableHead scope="col">{t.retention}</TableHead>
              <TableHead scope="col">{t.attendance}</TableHead>
            </>
          ) : null}
          {withSales ? <TableHead scope="col">{t.firstSales}</TableHead> : null}
          <TableHead scope="col">{t.payroll}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tab.rows.map((r) => (
          <TableRow key={r.employeeId}>
            <TableCell className="tabular-nums">{r.personnelNumber}</TableCell>
            <TableCell className="font-medium">{name(r)}</TableCell>
            <TableCell>{r.branch?.name ?? '—'}</TableCell>
            <TableCell>{r.position ?? '—'}</TableCell>
            <TableCell>
              <StatusBadge label={r.status} tone="neutral" />
            </TableCell>
            {withClientMetrics ? (
              <>
                <TableCell>
                  <CellValue cell={r.renewal} unit="PERCENT" />
                </TableCell>
                <TableCell>
                  <CellValue cell={r.retention} unit="PERCENT" />
                </TableCell>
                <TableCell>
                  <CellValue cell={r.attendance} unit="PERCENT" />
                </TableCell>
              </>
            ) : null}
            {withSales ? (
              <TableCell>
                <CellValue cell={r.firstSales} unit="COUNT" />
              </TableCell>
            ) : null}
            <TableCell>
              <CellValue cell={r.payrollAccrued} unit="MONEY_KZT" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ScrollTable>
  );
}

/** Аналитика сотрудников (ТЗ 2.5.6): вкладки по категориям; категория предварительная (Q-AN-03). */
export function EmployeesAnalyticsDashboardPage() {
  const m = useMessages().ad;
  const t = m.employees;
  const state = useDashboardScope(PERMISSIONS.ANALYTICS_EMPLOYEES_READ);
  const { scope, filters, branchId, ready } = state;
  const [params, setParams] = useSearchParams();
  const raw = params.get('category');
  const category: EmployeeCategory = (EMPLOYEE_CATEGORIES as readonly string[]).includes(raw ?? '')
    ? (raw as EmployeeCategory)
    : 'COACH';
  const query = {
    from: filters.from,
    to: filters.to,
    organizationId: scope.organizationParam,
    branchId,
  };
  const q = useQuery({
    queryKey: ['analytics-dashboard', 'employees', query],
    queryFn: () => analyticsDashboardApi.employees(query),
    enabled: ready,
  });
  const setCategory = (c: string) => {
    const next = new URLSearchParams(params);
    next.set('category', c);
    setParams(next, { replace: true });
  };
  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.description} />
      <DashboardFilters state={state} />
      {scope.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : scope.error ? (
        <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />
      ) : scope.organizationId === '' ? (
        <EmptyState title={m.dashboard.noOrganization} />
      ) : ready ? (
        <QueryBoundary query={q}>
          {(d) => {
            const items = d.tabs.map((x) => ({ value: x.category, label: x.label }));
            return (
              <div className="space-y-4">
                <p className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
                  <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    {t.provisional} {stripInternalCodes(d.classification.text)}
                  </span>
                </p>
                <p className="text-sm">
                  <span className="text-muted-foreground">{t.timeTracker}: </span>
                  <CellStatus cell={d.timeTracker} />
                </p>
                <Tabs value={category} onValueChange={setCategory}>
                  <ResponsiveTabsList
                    items={items}
                    value={category}
                    onValueChange={setCategory}
                    label={t.categoriesLabel}
                  />
                  {d.tabs.map((tab) => (
                    <TabsContent key={tab.category} value={tab.category} className="space-y-2 pt-3">
                      <p className="text-xs text-muted-foreground">
                        {fill(t.headcount, { n: tab.headcount })}
                      </p>
                      <CategoryTable tab={tab} />
                    </TabsContent>
                  ))}
                </Tabs>
                {d.notes.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {d.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          }}
        </QueryBoundary>
      ) : null}
    </div>
  );
}

function CellStatus({ cell }: { cell: KpiCell }) {
  return cell.status === 'OK' && cell.value !== null ? (
    <span>{cell.value}</span>
  ) : (
    <StatusText status={cell.status} questionId={cell.questionId} reason={cell.reason} />
  );
}
