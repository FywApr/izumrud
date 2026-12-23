import { DateField } from '@/components/common/DateField';
import { EMPLOYEE_STATUSES, PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileWarning, TrendingDown, UserMinus, UserPlus, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { useBranchOptions } from './employee-queries';

const ALL = '__all__';
const UTC = { timeZone: 'UTC' } as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Кадровая сводка (ТЗ 2.3.2): без финансовых данных детей; текучесть — «Нет данных» (Q-HR-01). */
export function EmployeesAnalyticsPage() {
  const m = useMessages().emp;
  const t = m.analytics;
  const [params, setParams] = useSearchParams();
  const from = DATE.test(params.get('from') ?? '') ? params.get('from')! : undefined;
  const to = DATE.test(params.get('to') ?? '') ? params.get('to')! : undefined;
  const branchId = params.get('branchId') ?? undefined;
  const periodInvalid = Boolean(from && to && to < from);
  const branches = useBranchOptions(PERMISSIONS.EMPLOYEES_ANALYTICS_READ);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (!v || v === ALL) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };
  const query = useQuery<Awaited<ReturnType<typeof employeesApi.analytics>>, ApiError>({
    queryKey: ['employees', 'analytics', { from, to, branchId }],
    queryFn: () => employeesApi.analytics({ from, to, branchId }),
    enabled: !periodInvalid,
  });
  const d = query.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.subtitle}
        actions={
          <Button asChild variant="ghost">
            <Link to="/employees">
              <ArrowLeft aria-hidden />
              {t.open}
            </Link>
          </Button>
        }
      />
      <section className="surface grid gap-3 p-4 sm:grid-cols-3" aria-label={m.list.filtersRegion}>
        <div className="space-y-1">
          <Label htmlFor="an-from" className="text-[11px] text-muted-foreground">
            {t.from}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="an-from"
            value={from ?? d?.period.from.slice(0, 10) ?? ''}
            onChange={(v) => set('from', v)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="an-to" className="text-[11px] text-muted-foreground">
            {t.to}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="an-to"
            value={to ?? d?.period.to.slice(0, 10) ?? ''}
            onChange={(v) => set('to', v)}
          />
        </div>
        <FilterSelect
          label={t.branch}
          className="lg:w-full lg:max-w-none"
          value={branchId ?? ALL}
          onChange={(v) => set('branchId', v)}
          options={[
            { value: ALL, label: m.list.allBranches },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        {periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-3">
            {t.periodInvalid}
          </p>
        ) : null}
      </section>

      {query.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.error ? (
        <ErrorState
          variant={query.error.status === 403 ? 'forbidden' : 'error'}
          description={query.error.message}
          requestId={query.error.requestId}
          onRetry={() => void query.refetch()}
        />
      ) : d ? (
        <>
          <p className="text-xs text-muted-foreground">
            {formatDate(d.period.from, UTC)} — {formatDate(d.period.to, UTC)}
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="hr-kpis">
            <KpiCard icon={Users} title={t.headcount} value={d.headcount} />
            <KpiCard icon={UserPlus} title={t.hired} value={d.hired} tone="teal" />
            <KpiCard icon={UserMinus} title={t.dismissed} value={d.dismissed} tone="rose" />
            <KpiCard
              icon={TrendingDown}
              title={t.turnover}
              tone="amber"
              value={
                <span className="block text-lg leading-tight sm:text-xl">
                  {d.turnoverPercent === null ? t.noData : `${d.turnoverPercent} %`}
                </span>
              }
              hint={d.turnoverPercent === null ? t.turnoverHint : undefined}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <PanelCard icon={Users} title={t.byStatus}>
              <ul className="divide-y divide-border/60 text-sm">
                {EMPLOYEE_STATUSES.map((s) => (
                  <li key={s} className="flex justify-between py-2">
                    <span>{m.status[s]}</span>
                    <span className="tabular-nums">{d.byStatus[s]}</span>
                  </li>
                ))}
              </ul>
            </PanelCard>
            <PanelCard icon={FileWarning} title={t.docsToUpdate}>
              <ul className="divide-y divide-border/60 text-sm">
                <li className="flex justify-between py-2">
                  <span>{t.docsGeneral}</span>
                  <span className="tabular-nums">{d.documentsToUpdate.general}</span>
                </li>
                <li className="flex justify-between py-2">
                  <span>{t.docsMedical}</span>
                  {d.documentsToUpdate.medical === null ? (
                    <span className="text-muted-foreground">{t.docsMedicalHidden}</span>
                  ) : (
                    <span className="tabular-nums">{d.documentsToUpdate.medical}</span>
                  )}
                </li>
              </ul>
            </PanelCard>
            <PanelCard icon={Users} title={t.byRole}>
              {d.byRole.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.empty}</p>
              ) : (
                <ul className="divide-y divide-border/60 text-sm">
                  {d.byRole.map((r) => (
                    <li key={r.code ?? 'none'} className="flex justify-between py-2">
                      <span>{r.code === null ? t.noRole : r.name}</span>
                      <span className="tabular-nums">{r.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PanelCard>
            <PanelCard icon={Users} title={t.byBranch}>
              {d.byBranch.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.empty}</p>
              ) : (
                <ul className="divide-y divide-border/60 text-sm">
                  {d.byBranch.map((b) => (
                    <li key={b.branchId} className="flex justify-between gap-2 py-2">
                      <span className="min-w-0 truncate">{b.name}</span>
                      <span className="tabular-nums">{b.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PanelCard>
          </div>
        </>
      ) : null}
    </div>
  );
}
