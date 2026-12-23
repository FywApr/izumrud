import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CapacityRankingView } from '@/components/analytics-dashboard/CapacityRankingView';
import { DashboardFilters } from '@/components/analytics-dashboard/DashboardFilters';
import { QueryBoundary } from '@/components/analytics-dashboard/QueryBoundary';
import { useDashboardScope } from '@/components/analytics-dashboard/use-dashboard-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useMessages } from '@/shared/i18n';

/** Порог загрузки: пустая строка — не задан; иначе число 0–100 (пользовательский параметр, Q-AN-06). */
function parseThreshold(raw: string): { value: number | undefined; invalid: boolean } {
  const s = raw.trim().replace(',', '.');
  if (s === '') return { value: undefined, invalid: false };
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 100
    ? { value: n, invalid: false }
    : { value: undefined, invalid: true };
}

/** Мощность филиалов (ТЗ 2.5.5): рейтинги резерва и ограничения роста, рекомендации. */
export function CapacityRankingPage() {
  const m = useMessages().ad;
  const t = m.capacity;
  const state = useDashboardScope();
  const { scope, filters, ready } = state;
  const [thresholdRaw, setThresholdRaw] = useState('');
  const threshold = parseThreshold(thresholdRaw);
  const params = {
    from: filters.from,
    to: filters.to,
    organizationId: scope.organizationParam,
    loadThresholdPercent: threshold.value,
  };
  const q = useQuery({
    queryKey: ['analytics-dashboard', 'capacity', params],
    queryFn: () => analyticsDashboardApi.capacityRanking(params),
    enabled: ready && !threshold.invalid,
  });
  const linkQuery = `?from=${filters.from}&to=${filters.to}`;
  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.description} />
      <DashboardFilters
        state={state}
        withBranch={false}
        extra={
          <div className="space-y-1">
            <Label htmlFor="ad-threshold" className="text-[11px] text-muted-foreground">
              {t.threshold}
            </Label>
            <Input
              id="ad-threshold"
              inputMode="decimal"
              className="h-12 w-full lg:w-32"
              value={thresholdRaw}
              aria-describedby="ad-threshold-hint"
              aria-invalid={threshold.invalid}
              onChange={(e) => setThresholdRaw(e.target.value)}
            />
          </div>
        }
      />
      <p id="ad-threshold-hint" className="text-xs text-muted-foreground">
        {t.thresholdHint}
      </p>
      {threshold.invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t.thresholdInvalid}
        </p>
      ) : null}
      {scope.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : scope.error ? (
        <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />
      ) : scope.organizationId === '' ? (
        <EmptyState title={m.dashboard.noOrganization} />
      ) : ready && !threshold.invalid ? (
        <QueryBoundary query={q}>
          {(d) => <CapacityRankingView data={d} query={linkQuery} />}
        </QueryBoundary>
      ) : null}
    </div>
  );
}
