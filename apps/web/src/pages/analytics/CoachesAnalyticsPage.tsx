import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { IdCard } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { analyticsApi } from '@/shared/api/analytics-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { useBranchOptions } from '../employees/employee-queries';
import { PeriodFields } from './analytics-ui';
import { fill, useAnalyticsFilters, useChurnText, useMetricText } from './analytics-utils';
import { AttentionBadges, RetentionCell } from './coach-ui';

const ALL = '__all__';

/**
 * Сводный дашборд тренеров (ТЗ 2.3.9): фильтры период/филиал/подразделение/тренер в URL; зона
 * внимания и цель удержания — с сервера; финансовые колонки — только при `financeVisible`.
 */
export function CoachesAnalyticsPage() {
  const m = useMessages();
  const t = m.an.coaches;
  const mt = useMetricText();
  const churnText = useChurnText();
  const { can } = useAuth();
  const f = useAnalyticsFilters();
  const branches = useBranchOptions(PERMISSIONS.COACHES_ANALYTICS_READ);
  const scope = useOrganizationScope(PERMISSIONS.COACHES_ANALYTICS_READ);
  const organizationId = scope.organizationParam;
  // Справочник подразделений — GET /departments (employees.read); без права фильтр скрыт.
  const canDepartments = can(PERMISSIONS.EMPLOYEES_READ);
  const departments = useQuery({
    queryKey: ['employees', 'departments', 'all', organizationId ?? null],
    queryFn: () => employeesApi.departments(undefined, organizationId),
    enabled: canDepartments && !scope.isLoading,
    staleTime: 30_000,
  });
  // Список тренеров — GET /coaches (groups.read); без права фильтр скрыт.
  const canCoaches = can(PERMISSIONS.GROUPS_READ);
  const coaches = useQuery({
    queryKey: ['coaches', { branchId: f.branchId ?? null }],
    queryFn: () => catalogApi.coaches({ branchId: f.branchId }),
    enabled: canCoaches,
    staleTime: 30_000,
  });
  const filters = {
    from: f.from,
    to: f.to,
    branchId: f.branchId,
    departmentId: f.departmentId,
    coachId: f.coachId,
    organizationId,
  };
  const query = useQuery({
    queryKey: ['analytics', 'coaches', filters],
    queryFn: () => analyticsApi.coaches(filters),
    enabled: !f.periodInvalid && !scope.isLoading,
  });
  const report = query.data;
  const items = report?.items ?? [];
  const finance = report?.financeVisible === true;
  const canEmployees = can(PERMISSIONS.EMPLOYEES_READ);
  const search = new URLSearchParams({ from: f.from, to: f.to });
  if (f.branchId) search.set('branchId', f.branchId);
  const hasFilters = Boolean(f.branchId || f.departmentId || f.coachId);

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.subtitle} />
      <section
        className="surface grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
        aria-label={m.an.clientWork.filters}
      >
        <PeriodFields from={f.from} to={f.to} onChange={f.set} />
        <OrganizationSelect
          scope={scope}
          className="lg:w-full lg:max-w-none"
          onChange={() => f.clear(['branchId', 'departmentId', 'coachId'])}
        />
        <FilterSelect
          label={m.an.branch}
          className="lg:w-full lg:max-w-none"
          value={f.branchId ?? ALL}
          onChange={(v) => f.set('branchId', v === ALL ? '' : v)}
          options={[
            { value: ALL, label: m.an.allBranches },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        {canDepartments ? (
          <FilterSelect
            label={t.department}
            className="lg:w-full lg:max-w-none"
            value={f.departmentId ?? ALL}
            onChange={(v) => f.set('departmentId', v === ALL ? '' : v)}
            options={[
              { value: ALL, label: t.allDepartments },
              ...(departments.data ?? []).map((d) => ({
                value: d.id,
                label:
                  d.status === 'ARCHIVED' ? fill(t.archivedDepartment, { name: d.name }) : d.name,
              })),
            ]}
          />
        ) : null}
        {canCoaches ? (
          <FilterSelect
            label={t.coach}
            className="lg:w-full lg:max-w-none"
            value={f.coachId ?? ALL}
            onChange={(v) => f.set('coachId', v === ALL ? '' : v)}
            options={[
              { value: ALL, label: t.allCoaches },
              ...(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName })),
            ]}
          />
        ) : null}
        {hasFilters ? (
          <div className="flex items-end sm:col-span-2 lg:col-span-3 xl:col-span-5">
            <Button
              type="button"
              variant="ghost"
              onClick={() => f.clear(['branchId', 'departmentId', 'coachId'])}
            >
              {t.resetFilters}
            </Button>
          </div>
        ) : null}
        {f.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-3">
            {m.an.periodInvalid}
          </p>
        ) : null}
      </section>

      {f.periodInvalid ? null : query.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.error ? (
        <ErrorState
          variant={toApiError(query.error).status === 403 ? 'forbidden' : 'error'}
          description={toApiError(query.error).message}
          requestId={toApiError(query.error).requestId}
          onRetry={() => void query.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState title={t.emptyTitle} description={t.emptyDescription} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" data-testid="retention-target">
            {fill(t.targetNote, { p: report?.retentionTargetPercent ?? '' })}
          </p>
          <div className="surface overflow-x-auto">
            <Table data-testid="coaches-table">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t.colCoach}</TableHead>
                  <TableHead scope="col">{t.colChildren}</TableHead>
                  <TableHead scope="col">{t.colGroups}</TableHead>
                  <TableHead scope="col">{t.colAttendance}</TableHead>
                  <TableHead scope="col">{t.colRenewal}</TableHead>
                  <TableHead scope="col">{t.colRetention}</TableHead>
                  <TableHead scope="col">{t.colChurn}</TableHead>
                  <TableHead scope="col">{t.colTrials}</TableHead>
                  {finance ? <TableHead scope="col">{t.colDebts}</TableHead> : null}
                  {finance ? <TableHead scope="col">{t.colTurnover}</TableHead> : null}
                  <TableHead scope="col">{t.colAttention}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((c) => (
                  <TableRow
                    key={c.coach.id}
                    data-attention={c.attention.length > 0 ? 'true' : undefined}
                  >
                    <TableCell className="min-w-48 font-medium whitespace-normal">
                      <span className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/coaches/analytics/${c.coach.id}?${search.toString()}`}
                          className="text-primary underline-offset-2 hover:underline"
                          aria-label={fill(t.open, { name: c.coach.fullName })}
                        >
                          {c.coach.fullName}
                        </Link>
                        {c.employeeId && canEmployees ? (
                          <Link
                            to={`/employees/${c.employeeId}`}
                            className="rounded text-muted-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            aria-label={fill(t.employeeCardLabel, { name: c.coach.fullName })}
                            title={t.employeeCard}
                          >
                            <IdCard className="size-4" aria-hidden />
                          </Link>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">{c.children}</TableCell>
                    <TableCell className="tabular-nums">{c.groups}</TableCell>
                    <TableCell className="tabular-nums">{mt.percent(c.attendance)}</TableCell>
                    <TableCell className="tabular-nums">{mt.percent(c.renewal)}</TableCell>
                    <TableCell className="tabular-nums">
                      <RetentionCell retention={c.retention} />
                    </TableCell>
                    <TableCell className="tabular-nums">{churnText(c.churn)}</TableCell>
                    <TableCell className="tabular-nums">
                      {c.trials.attended} / {c.trials.bookings}
                    </TableCell>
                    {finance ? (
                      <TableCell className="tabular-nums">
                        {c.debts ? `${c.debts.children} · ${formatMoney(c.debts.amount)}` : t.ok}
                      </TableCell>
                    ) : null}
                    {finance ? (
                      <TableCell className="tabular-nums">
                        {c.turnover
                          ? mt.isValue(c.turnover.status, c.turnover.amount)
                            ? formatMoney(c.turnover.amount)
                            : mt.count({ status: c.turnover.status, value: null })
                          : t.ok}
                      </TableCell>
                    ) : null}
                    <TableCell className="min-w-44 whitespace-normal">
                      <AttentionBadges reasons={c.attention} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
