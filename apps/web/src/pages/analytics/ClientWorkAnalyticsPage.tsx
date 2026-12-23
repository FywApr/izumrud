import {
  PERMISSIONS,
  type ClientWorkMetrics,
  type ClientWorkReport,
  type ClientWorkRow,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Repeat,
  ShieldCheck,
  TrendingDown,
  Users,
  Wallet,
  ListChecks,
  Contact,
  RotateCcw,
} from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { analyticsApi } from '@/shared/api/analytics-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatPercent } from '@/shared/lib/format';
import { useBranchOptions } from '../employees/employee-queries';
import { MetricValue, PeriodFields } from './analytics-ui';
import { fill, seriesRange, useAnalyticsFilters, useMetricText } from './analytics-utils';
import { ClientWorkSettings } from './ClientWorkSettings';
import { MonthlyLineChart } from './MonthlyLineChart';

const ALL = '__all__';

function ResultTable({
  caption,
  firstHeader,
  rows,
  target,
  renderFirst,
  detailLink,
}: {
  caption: string;
  firstHeader: string;
  rows: ClientWorkRow[];
  target: string;
  renderFirst: (r: ClientWorkRow) => React.ReactNode;
  detailLink?: (r: ClientWorkRow) => React.ReactNode;
}) {
  const t = useMessages().an.clientWork;
  return (
    <section className="space-y-2" aria-label={caption}>
      <h2 className="text-base font-semibold">{caption}</h2>
      {rows.length === 0 ? (
        <EmptyState title={t.emptyTitle} description={t.emptyDescription} />
      ) : (
        <div className="surface overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{firstHeader}</TableHead>
                <TableHead scope="col">{t.colBase}</TableHead>
                <TableHead scope="col">{t.renewal}</TableHead>
                <TableHead scope="col">{t.retention}</TableHead>
                <TableHead scope="col">{t.timelyPayment}</TableHead>
                <TableHead scope="col">{t.churn}</TableHead>
                <TableHead scope="col">{t.risks}</TableHead>
                <TableHead scope="col">{t.resolvedRisks}</TableHead>
                <TableHead scope="col">{t.coverage}</TableHead>
                {detailLink ? <TableHead scope="col">{t.colDetails}</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <ResultRow
                  key={(r.admin?.id ?? '') + (r.branch?.id ?? '')}
                  row={r}
                  target={target}
                  first={renderFirst(r)}
                  link={detailLink?.(r)}
                  withLink={Boolean(detailLink)}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function ResultRow(props: {
  row: ClientWorkRow;
  first: React.ReactNode;
  target: string;
  link: React.ReactNode;
  withLink: boolean;
}) {
  const t = useMessages().an.clientWork;
  const mt = useMetricText();
  const { row, first, target, link, withLink } = props;
  const x = row.metrics;
  return (
    <TableRow>
      <TableCell className="font-medium">{first}</TableCell>
      <TableCell className="tabular-nums">
        {x.assignedChildren} / {x.activeClients}
      </TableCell>
      <TableCell className="tabular-nums">{mt.percent(x.renewal)}</TableCell>
      <TableCell className="tabular-nums">
        <span>{mt.percent(x.retention)}</span>
        {x.retention.meetsTarget !== null ? (
          <Badge
            variant={x.retention.meetsTarget ? 'secondary' : 'destructive'}
            className="ml-2"
            title={fill(t.target, { p: target })}
          >
            {x.retention.meetsTarget ? t.meets : t.notMeets}
          </Badge>
        ) : null}
      </TableCell>
      <TableCell className="tabular-nums">{mt.percent(x.timelyPayment)}</TableCell>
      <TableCell className="tabular-nums">
        {x.churn.status === 'OK'
          ? x.churn.count
          : mt.percent({ status: x.churn.status, percent: null })}
      </TableCell>
      <TableCell className="tabular-nums">
        {mt.count({ status: x.risks.status, value: x.risks.inPeriod })}
      </TableCell>
      <TableCell className="tabular-nums">{mt.count(x.resolvedRisks)}</TableCell>
      <TableCell className="tabular-nums">{mt.percent(x.coverage)}</TableCell>
      {withLink ? <TableCell>{link}</TableCell> : null}
    </TableRow>
  );
}

function Kpis({ x, target }: { x: ClientWorkMetrics; target: string }) {
  const t = useMessages().an.clientWork;
  const mt = useMetricText();
  const pct = (m: { status: ClientWorkMetrics['renewal']['status']; percent: string | null }) => (
    <MetricValue value={mt.percent(m)} ok={mt.isValue(m.status, m.percent)} />
  );
  const cnt = (m: { status: ClientWorkMetrics['renewal']['status']; value: number | null }) => (
    <MetricValue value={mt.count(m)} ok={mt.isValue(m.status, m.value)} />
  );
  const meets = x.retention.meetsTarget;
  return (
    <div
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      role="group"
      aria-label={t.kpis}
      data-testid="client-work-kpis"
    >
      <KpiCard
        icon={Users}
        title={t.base}
        value={<MetricValue value={String(x.assignedChildren)} ok />}
        hint={fill(t.baseHint, { n: x.activeClients })}
      />
      <KpiCard icon={Repeat} tone="teal" title={t.renewal} value={pct(x.renewal)} />
      <KpiCard
        icon={ShieldCheck}
        tone={meets === false ? 'rose' : 'emerald'}
        title={t.retention}
        value={pct(x.retention)}
        hint={
          <>
            {fill(t.target, { p: x.retention.targetPercent ?? target })}
            {meets === null ? '' : ` — ${meets ? t.meets : t.notMeets}`}
          </>
        }
      />
      <KpiCard icon={Wallet} tone="sky" title={t.timelyPayment} value={pct(x.timelyPayment)} />
      <KpiCard
        icon={TrendingDown}
        tone="amber"
        title={t.churn}
        value={
          x.churn.status === 'OK' ? (
            <MetricValue value={String(x.churn.count)} ok />
          ) : (
            <MetricValue value={mt.percent({ status: x.churn.status, percent: null })} ok={false} />
          )
        }
        hint={x.churn.percent ? formatPercent(x.churn.percent) : undefined}
      />
      <KpiCard
        icon={AlertTriangle}
        tone="rose"
        title={t.risks}
        value={cnt({ status: x.risks.status, value: x.risks.inPeriod })}
        hint={
          x.risks.atEnd !== null && x.risks.status === 'OK'
            ? fill(t.risksHint, { n: x.risks.atEnd })
            : undefined
        }
      />
      <KpiCard
        icon={CheckCircle2}
        tone="teal"
        title={t.resolvedRisks}
        value={cnt(x.resolvedRisks)}
      />
      <KpiCard icon={Contact} tone="sky" title={t.coverage} value={pct(x.coverage)} />
      <KpiCard
        icon={RotateCcw}
        tone="amber"
        title={t.returningClients}
        value={cnt(x.returningClients)}
      />
      <KpiCard
        icon={ListChecks}
        tone="amber"
        title={t.taskCompletion}
        value={pct(x.taskCompletion)}
      />
    </div>
  );
}

function Chart({
  from: _from,
  to,
  branchId,
  adminId,
  organizationId,
  target,
}: {
  from: string;
  to: string;
  branchId?: string;
  adminId?: string;
  organizationId: string;
  target: string;
}) {
  const t = useMessages().an.clientWork;
  const range = seriesRange(to);
  const query = useQuery({
    queryKey: ['analytics', 'series', { ...range, branchId, adminId, organizationId }],
    queryFn: () => analyticsApi.series({ ...range, branchId, adminId, organizationId }),
  });
  const items = query.data?.items ?? [];
  const hasData = items.some((i) => i.renewal.status === 'OK' || i.retention.status === 'OK');
  return (
    <section className="surface space-y-3 p-4 sm:p-5" aria-label={t.chartTitle}>
      <header>
        <h2 className="text-base font-semibold">{t.chartTitle}</h2>
        <p className="text-sm text-muted-foreground">{t.chartDescription}</p>
      </header>
      {query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : query.error ? (
        <ErrorState
          variant={toApiError(query.error).status === 403 ? 'forbidden' : 'error'}
          description={toApiError(query.error).message}
          onRetry={() => void query.refetch()}
        />
      ) : !hasData ? (
        <EmptyState title={t.chartEmpty} description={t.chartEmptyDescription} />
      ) : (
        <MonthlyLineChart
          items={items}
          targetPercent={query.data?.retentionTargetPercent ?? target}
        />
      )}
    </section>
  );
}

/** Аналитика клиентской работы администраторов (ТЗ 2.4.3). */
export function ClientWorkAnalyticsPage() {
  const m = useMessages();
  const t = m.an.clientWork;
  const { can } = useAuth();
  const f = useAnalyticsFilters();
  const branches = useBranchOptions(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ);
  const scope = useOrganizationScope(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ);
  const organizationId = scope.organizationParam;
  const base = { from: f.from, to: f.to, branchId: f.branchId, organizationId };
  const query = useQuery<ClientWorkReport>({
    queryKey: ['analytics', 'client-work', { ...base, adminId: f.adminId }],
    queryFn: () => analyticsApi.clientWork({ ...base, adminId: f.adminId }),
    enabled: !f.periodInvalid && !scope.isLoading,
  });
  // Список администраторов берётся из отчёта без фильтра по администратору.
  const adminsQuery = useQuery<ClientWorkReport>({
    queryKey: ['analytics', 'client-work', { ...base, adminId: undefined }],
    queryFn: () => analyticsApi.clientWork(base),
    enabled: !f.periodInvalid && !scope.isLoading && Boolean(f.adminId),
  });
  const d = query.data;
  const adminSource = f.adminId ? adminsQuery.data : d;
  const admins = (adminSource?.byAdmin ?? []).flatMap((r) => (r.admin ? [r.admin] : []));
  const empty =
    d !== undefined &&
    d.total.assignedChildren === 0 &&
    d.byAdmin.length === 0 &&
    d.byBranch.length === 0;
  const childrenLink = (branchId: string) => {
    const p = new URLSearchParams({ branchId, status: 'ACTIVE' });
    return `/children?${p.toString()}`;
  };
  /** Действующие дети, у которых пользователь — текущий ответственный администратор (ТЗ 2.4.3). */
  const adminChildrenLink = (userId: string) => {
    const p = new URLSearchParams({ responsibleAdminId: userId, status: 'ACTIVE' });
    if (f.branchId) p.set('branchId', f.branchId);
    return `/children?${p.toString()}`;
  };
  const canOpenChildren = can(PERMISSIONS.CHILDREN_READ);

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.subtitle} />
      <section
        className="surface grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label={t.filters}
      >
        <PeriodFields from={f.from} to={f.to} onChange={f.set} />
        <OrganizationSelect
          scope={scope}
          className="lg:w-full lg:max-w-none"
          onChange={() => f.set('branchId', '')}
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
        <FilterSelect
          label={m.an.admin}
          className="lg:w-full lg:max-w-none"
          value={f.adminId ?? ALL}
          onChange={(v) => f.set('adminId', v === ALL ? '' : v)}
          options={[
            { value: ALL, label: m.an.allAdmins },
            ...admins.map((a) => ({ value: a.id, label: a.fullName })),
          ]}
        />
        {f.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-4">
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
      ) : d ? (
        <>
          {empty ? <EmptyState title={t.emptyTitle} description={t.emptyDescription} /> : null}
          <Kpis x={d.total} target={d.retentionTargetPercent} />
          <Chart
            from={f.from}
            to={f.to}
            branchId={f.branchId}
            adminId={f.adminId}
            organizationId={d.organizationId}
            target={d.retentionTargetPercent}
          />
          <ResultTable
            caption={t.byAdmin}
            firstHeader={t.colAdmin}
            rows={d.byAdmin}
            target={d.retentionTargetPercent}
            renderFirst={(r) => r.admin?.fullName ?? t.noAdmin}
            detailLink={
              canOpenChildren
                ? (r) =>
                    r.admin ? (
                      <Link
                        to={adminChildrenLink(r.admin.id)}
                        className="text-primary underline-offset-2 hover:underline"
                        aria-label={fill(t.openAdminChildrenLabel, { name: r.admin.fullName })}
                      >
                        {t.openAdminChildren}
                      </Link>
                    ) : null
                : undefined
            }
          />
          <ResultTable
            caption={t.byBranch}
            firstHeader={t.colBranch}
            rows={d.byBranch}
            target={d.retentionTargetPercent}
            renderFirst={(r) => r.branch?.name ?? '—'}
            detailLink={(r) =>
              r.branch ? (
                <Link
                  to={childrenLink(r.branch.id)}
                  className="text-primary underline-offset-2 hover:underline"
                  aria-label={fill(t.openChildrenLabel, { name: r.branch.name })}
                >
                  {t.openChildren}
                </Link>
              ) : null
            }
          />
          {can(PERMISSIONS.CLIENT_WORK_CONFIGURE) ? (
            <ClientWorkSettings organizationId={d.organizationId} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
