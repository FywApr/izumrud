import { PERMISSIONS, type TrialSalesRow, type TrialsAnalyticsView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { CellValue } from '@/components/analytics-dashboard/CellValue';
import { DashboardFilters } from '@/components/analytics-dashboard/DashboardFilters';
import { QueryBoundary } from '@/components/analytics-dashboard/QueryBoundary';
import { ScrollTable } from '@/components/analytics-dashboard/ScrollTable';
import { fill, formatCount } from '@/components/analytics-dashboard/kpi-format';
import { useDashboardScope } from '@/components/analytics-dashboard/use-dashboard-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList } from '@/components/common/ResponsiveTabs';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { formatDate, formatMoney, formatPercent } from '@/shared/lib/format';

const CUTS = ['byDay', 'byBranch', 'byCoach', 'byGroup', 'byDirection'] as const;
type Cut = (typeof CUTS)[number];

const conversion = (v: string | null, none: string) => (v === null ? none : formatPercent(v));

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="surface min-w-0 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function CutTable({ rows, label, cut }: { rows: TrialSalesRow[]; label: string; cut: Cut }) {
  const t = useMessages().ad.trials;
  const none = useMessages().common.noData;
  if (rows.length === 0) return <EmptyState title={t.empty} />;
  return (
    <ScrollTable label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t.colKey}</TableHead>
          <TableHead scope="col">{t.bookings}</TableHead>
          <TableHead scope="col">{t.bookedChildren}</TableHead>
          <TableHead scope="col">{t.attended}</TableHead>
          <TableHead scope="col">{t.noShow}</TableHead>
          <TableHead scope="col">{t.firstSales}</TableHead>
          <TableHead scope="col">{t.conversion}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="font-medium">
              {cut === 'byDay' && /^\d{4}-\d{2}-\d{2}$/.test(r.label)
                ? formatDate(r.label)
                : r.label}
            </TableCell>
            <TableCell className="tabular-nums">{formatCount(r.bookings)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.bookedChildren)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.attended)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.noShow)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.firstSales)}</TableCell>
            <TableCell className="tabular-nums">{conversion(r.conversion, none)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </ScrollTable>
  );
}

function Content({ d }: { d: TrialsAnalyticsView }) {
  const t = useMessages().ad.trials;
  const none = useMessages().common.noData;
  const [cut, setCut] = useState<Cut>('byDay');
  const items = CUTS.map((c) => ({ value: c, label: t[c] }));
  return (
    <div className="space-y-6">
      <p className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {t.methodology}: {stripInternalCodes(d.methodology.text)}
        </span>
      </p>

      <section className="space-y-2" aria-label={t.totals}>
        <h2 className="text-base font-semibold">{t.totals}</h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <Stat label={t.bookings} value={formatCount(d.totals.bookings)} />
          <Stat label={t.bookedChildren} value={formatCount(d.totals.bookedChildren)} />
          <Stat label={t.attended} value={formatCount(d.totals.attended)} />
          <Stat label={t.noShow} value={formatCount(d.totals.noShow)} />
          <Stat label={t.firstSales} value={formatCount(d.totals.firstSales)} />
          <Stat label={t.conversion} value={conversion(d.totals.conversion, none)} />
        </dl>
        <p className="text-xs text-muted-foreground">
          {fill(t.conversionHint, {
            num: d.formula.numerator,
            den: d.formula.denominator,
            days: d.formula.windowDays,
          })}
          {d.formula.windowAgreed ? '' : ` ${t.windowNotAgreed}`}
        </p>
      </section>

      <section className="space-y-2" aria-label={t.paidTitle}>
        <h2 className="text-base font-semibold">{t.paidTitle}</h2>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t.paidCount} value={formatCount(d.paidTrials.count)} />
          <Stat label={t.paidCharged} value={formatMoney(d.paidTrials.charged)} />
          <Stat label={t.offsetAmount} value={formatMoney(d.paidTrials.offsetAmount)} />
          <Stat label={t.offsetCount} value={formatCount(d.paidTrials.offsetCount)} />
        </dl>
        <p className="text-xs text-muted-foreground">{t.paidNote}</p>
      </section>

      <section className="space-y-2" aria-label={t.cutsLabel}>
        <Tabs value={cut} onValueChange={(v) => setCut(v as Cut)}>
          <ResponsiveTabsList
            items={items}
            value={cut}
            onValueChange={(v) => setCut(v as Cut)}
            label={t.cutsLabel}
          />
          {CUTS.map((c) => (
            <TabsContent key={c} value={c} className="pt-3">
              <CutTable rows={d[c]} label={t[c]} cut={c} />
            </TabsContent>
          ))}
        </Tabs>
      </section>

      <section className="space-y-2" aria-label={t.admins}>
        <h2 className="text-base font-semibold">{t.admins}</h2>
        {d.administrators.length === 0 ? (
          <EmptyState title={t.empty} />
        ) : (
          <ScrollTable label={t.admins}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t.adminName}</TableHead>
                <TableHead scope="col">{t.adminFirstSales}</TableHead>
                <TableHead scope="col">{t.adminFirstSalesAmount}</TableHead>
                <TableHead scope="col">{t.adminRenewal}</TableHead>
                <TableHead scope="col">{t.adminTurnover}</TableHead>
                <TableHead scope="col">{t.adminPlan}</TableHead>
                <TableHead scope="col">{t.adminEvents}</TableHead>
                <TableHead scope="col">{t.adminGoods}</TableHead>
                <TableHead scope="col">{t.adminQualities}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.administrators.map((a) => (
                <TableRow key={a.adminId}>
                  <TableCell className="font-medium">{a.fullName}</TableCell>
                  <TableCell className="tabular-nums">{formatCount(a.firstSales)}</TableCell>
                  <TableCell className="tabular-nums">{formatMoney(a.firstSalesAmount)}</TableCell>
                  <TableCell>
                    <CellValue cell={a.renewal} unit="PERCENT" />
                  </TableCell>
                  <TableCell>
                    <CellValue cell={a.turnover} unit="MONEY_KZT" />
                  </TableCell>
                  <TableCell>
                    <CellValue cell={a.planFulfilment} unit="PERCENT" />
                  </TableCell>
                  <TableCell>
                    <CellValue cell={a.eventSales} unit="MONEY_KZT" />
                  </TableCell>
                  <TableCell>
                    <CellValue cell={a.goodsSales} unit="MONEY_KZT" />
                  </TableCell>
                  <TableCell>
                    <CellValue cell={a.professionalQualities} unit="COUNT" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </ScrollTable>
        )}
      </section>

      {d.notes.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {d.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Пробные и первые продажи (ТЗ 2.5.7): итоги, разрезы, платные пробные, таблица администраторов. */
export function TrialsSalesPage() {
  const m = useMessages().ad;
  const t = m.trials;
  const state = useDashboardScope(PERMISSIONS.TRIALS_ANALYTICS_READ);
  const { scope, filters, branchId, ready } = state;
  const params = {
    from: filters.from,
    to: filters.to,
    organizationId: scope.organizationParam,
    branchId,
  };
  const q = useQuery({
    queryKey: ['analytics-dashboard', 'trials', params],
    queryFn: () => analyticsDashboardApi.trials(params),
    enabled: ready,
  });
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
        <QueryBoundary query={q}>{(d) => <Content d={d} />}</QueryBoundary>
      ) : null}
    </div>
  );
}
