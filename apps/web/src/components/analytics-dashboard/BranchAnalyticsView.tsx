import { DateField } from '@/components/common/DateField';
import type { KpiBranchAnalytics } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Label } from '@/components/ui/label';
import { defaultPeriod } from '@/pages/analytics/analytics-utils';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useMessages } from '@/shared/i18n';
import { DrillHost } from './DrillHost';
import { GroupsTable } from './GroupsTable';
import { KpiCardView, type DrillRequest } from './KpiCardView';
import { RankingTable, RecommendationsList } from './CapacityRankingView';
import { fill } from './kpi-format';

/** Содержимое аналитики филиала (ТЗ 2.5.2, 2.5.5): карточки, мощность, группы, рекомендации. */
export function BranchAnalyticsContent({ data }: { data: KpiBranchAnalytics }) {
  const m = useMessages();
  const t = m.ad.branchPage;
  const [drill, setDrill] = useState<DrillRequest | null>(null);
  const names = new Map([[data.branch.id, data.branch.name]]);
  return (
    <div className="space-y-6">
      {data.dashboard.notes.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {data.dashboard.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.dashboard.cards.map((c) => (
          <KpiCardView key={c.code} card={c} onDrill={setDrill} />
        ))}
      </div>
      {data.capacity ? (
        <section className="space-y-2" aria-label={t.capacityTitle}>
          <h2 className="text-base font-semibold">{t.capacityTitle}</h2>
          <RankingTable
            rows={[data.capacity]}
            label={t.capacityTitle}
            withThreshold={false}
            query=""
          />
        </section>
      ) : null}
      <section className="space-y-2" aria-label={t.groupsTitle}>
        <h2 className="text-base font-semibold">{t.groupsTitle}</h2>
        <GroupsTable rows={data.groups.rows} />
        {data.groups.total > data.groups.rows.length ? (
          <p className="text-xs text-muted-foreground">
            {fill(t.groupsTruncated, { shown: data.groups.rows.length, total: data.groups.total })}
          </p>
        ) : null}
      </section>
      <section className="space-y-2" aria-label={t.recommendations}>
        <h2 className="text-base font-semibold">{t.recommendations}</h2>
        <RecommendationsList items={data.recommendations} branchNames={names} />
      </section>
      <DrillHost request={drill} onClose={() => setDrill(null)} branchNames={names} />
    </div>
  );
}

/** Вкладка «Аналитика» карточки филиала: собственный период (по умолчанию — текущий месяц). */
export function BranchAnalyticsTab({
  branchId,
  organizationId,
}: {
  branchId: string;
  organizationId: string;
}) {
  const t = useMessages().ad;
  const [period, setPeriod] = useState(() => defaultPeriod());
  // Пустая/неверная дата или перевёрнутый период — запрос не выполняется, показывается сообщение.
  const invalid = !period.from || !period.to || period.to < period.from;
  const q = useQuery({
    queryKey: ['analytics-dashboard', 'branch', branchId, organizationId, period],
    queryFn: () => analyticsDashboardApi.branchAnalytics(branchId, { ...period, organizationId }),
    enabled: !invalid,
  });
  return (
    <div className="space-y-4">
      <div className="surface flex flex-wrap items-end gap-3 p-3">
        <div className="space-y-1">
          <Label htmlFor="ad-tab-from">{t.filters.from}</Label>
          <DateField
            clearable
            id="ad-tab-from"
            value={period.from}
            onChange={(v) => setPeriod((p) => ({ ...p, from: v }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ad-tab-to">{t.filters.to}</Label>
          <DateField
            clearable
            id="ad-tab-to"
            value={period.to}
            onChange={(v) => setPeriod((p) => ({ ...p, to: v }))}
          />
        </div>
      </div>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t.filters.periodInvalid}
        </p>
      ) : q.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data ? (
        <BranchAnalyticsContent data={q.data} />
      ) : null}
    </div>
  );
}
