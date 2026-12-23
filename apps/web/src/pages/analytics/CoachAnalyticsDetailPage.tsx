import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, IdCard } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Button } from '@/components/ui/button';
import { analyticsApi } from '@/shared/api/analytics-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { PeriodFields } from './analytics-ui';
import { fill, useAnalyticsFilters } from './analytics-utils';
import { CoachDashboardView } from './coach-ui';

/** Индивидуальный дашборд тренера для руководства (ТЗ 2.3.8): GET /analytics/coaches/:id/dashboard. */
export function CoachAnalyticsDetailPage() {
  const m = useMessages();
  const t = m.an.coaches;
  const { can } = useAuth();
  const { coachId = '' } = useParams();
  const f = useAnalyticsFilters();
  const scope = useOrganizationScope(PERMISSIONS.COACHES_ANALYTICS_READ);
  const period = {
    from: f.from,
    to: f.to,
    branchId: f.branchId,
    organizationId: scope.organizationParam,
  };
  const query = useQuery({
    queryKey: ['analytics', 'coach-dashboard', coachId, period],
    queryFn: () => analyticsApi.coachDashboard(coachId, period),
    enabled: !f.periodInvalid && !scope.isLoading && Boolean(coachId),
  });
  const d = query.data;
  const error = query.error ? toApiError(query.error) : null;
  const back = new URLSearchParams({ from: f.from, to: f.to });
  if (f.branchId) back.set('branchId', f.branchId);

  return (
    <div className="space-y-5">
      <PageHeader
        title={d ? d.coach.fullName : t.detailTitle}
        description={
          d && d.coach.branches.length > 0
            ? `${t.individual} · ${fill(t.branches, { list: d.coach.branches.map((b) => b.name).join(', ') })}`
            : t.individual
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {d?.coach.employeeId && can(PERMISSIONS.EMPLOYEES_READ) ? (
              <Button asChild variant="outline">
                <Link to={`/employees/${d.coach.employeeId}`}>
                  <IdCard aria-hidden />
                  {t.employeeCard}
                </Link>
              </Button>
            ) : null}
            <Button asChild variant="ghost">
              <Link to={`/coaches/analytics?${back.toString()}`}>
                <ArrowLeft aria-hidden />
                {t.back}
              </Link>
            </Button>
          </div>
        }
      />
      <section
        className="surface grid gap-3 p-4 sm:grid-cols-2"
        aria-label={m.an.clientWork.filters}
      >
        <PeriodFields from={f.from} to={f.to} onChange={f.set} />
        {f.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {m.an.periodInvalid}
          </p>
        ) : null}
      </section>
      {f.periodInvalid ? null : query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : error?.status === 404 ? (
        <EmptyState title={t.notFound} />
      ) : error ? (
        <ErrorState
          variant={error.status === 403 ? 'forbidden' : 'error'}
          description={error.message}
          requestId={error.requestId}
          onRetry={() => void query.refetch()}
        />
      ) : d ? (
        <CoachDashboardView data={d} />
      ) : null}
    </div>
  );
}
