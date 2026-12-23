import { DateField } from '@/components/common/DateField';
import {
  PERMISSIONS,
  type NetworkBranchType,
  type NetworkMetricKey,
  type NetworkOverview,
  NETWORK_METRIC_KEYS,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useBranchOptions } from '@/pages/employees/employee-queries';
import { useAnalyticsFilters } from '@/pages/analytics/analytics-utils';
import { franchiseNetworkApi } from '@/shared/api/franchise-network-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { humanSourceLabel } from '@/shared/lib/source-label';
import { formatDateTime } from '@/shared/lib/format';
import { formatNetworkMetric, problemHref } from './network-utils';

const ALL = '__all__';
const PERMISSION = PERMISSIONS.FRANCHISE_NETWORK_READ;
const isType = (v: string | null): v is NetworkBranchType => v === 'OWN' || v === 'FRANCHISE';

function MetricCell({
  k,
  metric,
}: {
  k: NetworkMetricKey;
  metric: NetworkOverview['rows'][number]['metrics'][NetworkMetricKey];
}) {
  const messages = useMessages();
  const t = messages.frn.network.metrics;
  const text = formatNetworkMetric(k, metric);
  const source = humanSourceLabel(metric.source, messages);
  return (
    <div className="min-w-32 max-w-48" title={source ? t.sourceLabel(source) : undefined}>
      {text !== null ? (
        <span className="font-medium tabular-nums">{text}</span>
      ) : (
        <>
          <span className="block text-sm text-muted-foreground">{t.noData}</span>
          <span className="block text-[11px] leading-tight text-muted-foreground">
            {metric.reason ? stripInternalCodes(metric.reason) : null}
          </span>
        </>
      )}
    </div>
  );
}

/** Контроль сети (ТЗ 2.5.11): фильтры в URL, сравнение OWN/FRANCHISE, показатели организаций, проблемы со ссылками. */
export function NetworkControlTab() {
  const m = useMessages().frn.network;
  const f = m.filters;
  const filters = useAnalyticsFilters();
  const [params] = useSearchParams();
  const organizationId = params.get('organizationId') ?? '';
  const city = params.get('city') ?? '';
  const typeParam = params.get('type');
  const type = isType(typeParam) ? typeParam : '';
  // null — поле показывает значение из адреса; строка — пользователь вводит город.
  const [draft, setDraft] = useState<string | null>(null);
  const cityDraft = draft ?? city;

  const organizations = useQuery({
    queryKey: ['accessible-organizations', PERMISSION],
    queryFn: () => organizationsApi.accessible(PERMISSION),
    staleTime: 60_000,
  });
  const branchOptions = useBranchOptions(PERMISSION);
  const branches = useMemo(
    () =>
      (branchOptions.data ?? []).filter(
        (b) => !organizationId || b.organization.id === organizationId,
      ),
    [branchOptions.data, organizationId],
  );
  const branchId =
    filters.branchId && branches.some((b) => b.id === filters.branchId)
      ? filters.branchId
      : undefined;

  const query = {
    from: filters.from,
    to: filters.to,
    organizationId: organizationId || undefined,
    branchId,
    city: city || undefined,
    type: type || undefined,
  };
  const overview = useQuery({
    queryKey: ['franchise-network', 'overview', query],
    queryFn: () => franchiseNetworkApi.networkOverview(query),
    enabled: !filters.periodInvalid,
  });
  const anyFilter = Boolean(organizationId || branchId || city || type);

  const setCity = () => {
    if (cityDraft.trim() !== city) filters.set('city', cityDraft.trim());
    setDraft(null);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{m.title}</h2>
        <p className="text-sm text-muted-foreground">{m.description}</p>
      </div>

      <section className="space-y-2" aria-label={m.filtersLabel}>
        <div className="surface grid grid-cols-1 items-end gap-3 p-3 sm:grid-cols-2 lg:flex lg:flex-wrap">
          <FilterSelect
            label={f.organization}
            value={organizationId || ALL}
            onChange={(v) => {
              filters.set('organizationId', v === ALL ? '' : v);
              filters.clear(['branchId']);
            }}
            options={[
              { value: ALL, label: f.allOrganizations },
              ...(organizations.data ?? []).map((o) => ({ value: o.id, label: o.name })),
            ]}
          />
          <FilterSelect
            label={f.branch}
            value={branchId ?? ALL}
            onChange={(v) => filters.set('branchId', v === ALL ? '' : v)}
            options={[
              { value: ALL, label: f.allBranches },
              ...branches.map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <FilterSelect
            label={f.type}
            value={type || ALL}
            onChange={(v) => filters.set('type', v === ALL ? '' : v)}
            options={[
              { value: ALL, label: f.allTypes },
              { value: 'OWN', label: m.types.OWN },
              { value: 'FRANCHISE', label: m.types.FRANCHISE },
            ]}
          />
          <div className="space-y-1">
            <Label htmlFor="net-city" className="text-[11px] text-muted-foreground">
              {f.city}
            </Label>
            <Input
              id="net-city"
              className="h-12"
              value={cityDraft}
              maxLength={120}
              title={f.cityHint}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={setCity}
              onKeyDown={(e) => e.key === 'Enter' && setCity()}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="net-from" className="text-[11px] text-muted-foreground">
              {f.from}
            </Label>
            <DateField
              clearable
              id="net-from"
              className="h-12"
              value={filters.from}
              onChange={(v) => v && filters.set('from', v)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="net-to" className="text-[11px] text-muted-foreground">
              {f.to}
            </Label>
            <DateField
              clearable
              id="net-to"
              className="h-12"
              value={filters.to}
              onChange={(v) => v && filters.set('to', v)}
            />
          </div>
          {anyFilter ? (
            <Button
              type="button"
              variant="outline"
              className="h-12"
              onClick={() => filters.clear(['organizationId', 'branchId', 'city', 'type'])}
            >
              {f.reset}
            </Button>
          ) : null}
        </div>
        {filters.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive">
            {f.periodInvalid}
          </p>
        ) : null}
      </section>

      <aside
        className="surface space-y-1 p-3 text-sm text-muted-foreground"
        aria-label={m.methodology.title}
        data-testid="network-methodology"
      >
        <p className="flex items-center gap-2 font-medium text-foreground">
          <Info className="size-4" aria-hidden />
          {m.methodology.title}
        </p>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>{m.methodology.revenue}</li>
          <li>{m.methodology.source}</li>
          <li>{m.methodology.noData}</li>
          <li>{m.methodology.region}</li>
        </ul>
      </aside>

      {overview.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : overview.isError ? (
        <ErrorState
          error={overview.error}
          title={m.loadError}
          onRetry={() => void overview.refetch()}
        />
      ) : overview.data ? (
        <NetworkResult data={overview.data} />
      ) : null}
    </div>
  );
}

function NetworkResult({ data }: { data: NetworkOverview }) {
  const m = useMessages().frn.network;
  if (data.rows.length === 0) return <EmptyState title={m.empty} description={m.emptyHint} />;
  return (
    <div className="space-y-6">
      <section className="space-y-2" aria-labelledby="net-comparison">
        <h3 id="net-comparison" className="text-base font-semibold">
          {m.comparison.title}
        </h3>
        <div className="surface">
          <Table>
            <caption className="sr-only">{m.comparison.caption}</caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{m.comparison.metric}</TableHead>
                <TableHead scope="col">{m.types.OWN}</TableHead>
                <TableHead scope="col">{m.types.FRANCHISE}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {NETWORK_METRIC_KEYS.map((k) => (
                <TableRow key={k}>
                  <TableHead scope="row" className="font-medium whitespace-normal">
                    {m.metricLabels[k]}
                  </TableHead>
                  <TableCell>
                    <MetricCell k={k} metric={data.comparison.OWN[k]} />
                  </TableCell>
                  <TableCell>
                    <MetricCell k={k} metric={data.comparison.FRANCHISE[k]} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="space-y-2" aria-labelledby="net-problems">
        <h3 id="net-problems" className="text-base font-semibold">
          {m.problems.title}
        </h3>
        {data.problems.length === 0 ? (
          <p className="surface p-4 text-sm text-muted-foreground">{m.problems.empty}</p>
        ) : (
          <ul className="surface divide-y" data-testid="network-problems">
            {data.problems.map((p) => (
              <li
                key={`${p.kind}-${p.organizationId}`}
                className="flex flex-wrap items-center justify-between gap-2 p-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      label={m.problems.kinds[p.kind] ?? p.kind}
                      tone={p.kind === 'CRITICAL_FINDING' ? 'danger' : 'warning'}
                    />
                    <span className="text-sm font-semibold break-words">{p.organizationName}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {p.title} · {m.problems.count(p.count)}
                  </p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link
                    to={problemHref(p)}
                    aria-label={m.problems.openLabel(p.title, p.organizationName)}
                  >
                    {m.problems.open}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-labelledby="net-metrics">
        <h3 id="net-metrics" className="text-base font-semibold">
          {m.metrics.title}
        </h3>
        <div className="surface">
          <Table>
            <caption className="sr-only">{m.metrics.caption}</caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="sticky left-0 z-10 min-w-40 bg-card">
                  {m.metrics.organization}
                </TableHead>
                {NETWORK_METRIC_KEYS.map((k) => (
                  <TableHead key={k} scope="col" className="min-w-32 whitespace-normal">
                    {m.metricLabels[k]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.organizationId}>
                  <TableHead
                    scope="row"
                    className="sticky left-0 z-10 min-w-40 bg-card align-top whitespace-normal"
                  >
                    <Link
                      to={`/franchise/${r.organizationId}`}
                      className="font-semibold hover:text-primary hover:underline"
                    >
                      {r.organizationName}
                    </Link>
                    <span className="block text-[11px] font-normal text-muted-foreground">
                      {m.types[r.type]}
                      {r.cities.length > 0 ? ` · ${r.cities.join(', ')}` : ''}
                    </span>
                  </TableHead>
                  {NETWORK_METRIC_KEYS.map((k) => (
                    <TableCell key={k} className="align-top">
                      <MetricCell k={k} metric={r.metrics[k]} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        {data.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {m.generatedAt(formatDateTime(data.generatedAt))}
      </p>
    </div>
  );
}
