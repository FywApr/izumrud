import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { BranchAnalyticsContent } from '@/components/analytics-dashboard/BranchAnalyticsView';
import { DashboardFilters } from '@/components/analytics-dashboard/DashboardFilters';
import { QueryBoundary } from '@/components/analytics-dashboard/QueryBoundary';
import { useDashboardScope } from '@/components/analytics-dashboard/use-dashboard-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useMessages } from '@/shared/i18n';

/** Аналитика одного филиала: переход из таблицы филиалов дашборда (ТЗ 2.5.2). */
export function BranchAnalyticsPage() {
  const m = useMessages().ad;
  const { id = '' } = useParams();
  const state = useDashboardScope();
  const { scope, filters, ready } = state;
  const params = { from: filters.from, to: filters.to, organizationId: scope.organizationParam };
  const q = useQuery({
    queryKey: ['analytics-dashboard', 'branch', id, params],
    queryFn: () => analyticsDashboardApi.branchAnalytics(id, params),
    enabled: ready && id !== '',
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title={q.data ? `${m.branchPage.title}: ${q.data.branch.name}` : m.branchPage.title}
        actions={
          <Button asChild variant="outline">
            <Link to={`/analytics/dashboard?from=${filters.from}&to=${filters.to}`}>
              <ArrowLeft aria-hidden />
              {m.branchPage.back}
            </Link>
          </Button>
        }
      />
      <DashboardFilters state={state} withBranch={false} />
      {scope.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : scope.error ? (
        <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />
      ) : scope.organizationId === '' ? (
        <EmptyState title={m.dashboard.noOrganization} />
      ) : ready ? (
        <QueryBoundary query={q}>{(d) => <BranchAnalyticsContent data={d} />}</QueryBoundary>
      ) : null}
    </div>
  );
}
