import type { CapacityRanking, CapacityRankingRow, CapacityRecommendation } from '@izumrud/shared';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMessages } from '@/shared/i18n';
import { formatPercent } from '@/shared/lib/format';
import { ScrollTable } from './ScrollTable';
import { fill, formatCount } from './kpi-format';

type RankingRow = CapacityRankingRow & { atOrAboveThreshold?: boolean | null };

export function RankingTable({
  rows,
  label,
  withThreshold,
  query,
}: {
  rows: RankingRow[];
  label: string;
  withThreshold: boolean;
  query: string;
}) {
  const t = useMessages().ad.capacity;
  const dash = (v: number | string | null) => (v === null ? t.noDataShort : formatCount(v));
  if (rows.length === 0) return <EmptyState title={t.empty} />;
  return (
    <ScrollTable label={label}>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">{t.branch}</TableHead>
          <TableHead scope="col">{t.available}</TableHead>
          <TableHead scope="col">{t.occupied}</TableHead>
          <TableHead scope="col">{t.free}</TableHead>
          <TableHead scope="col">{t.load}</TableHead>
          <TableHead scope="col">{t.capacity}</TableHead>
          <TableHead scope="col">{t.enrollments}</TableHead>
          <TableHead scope="col">{t.freePlaces}</TableHead>
          {withThreshold ? <TableHead scope="col">{t.threshold}</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.branchId}>
            <TableCell className="font-medium">
              <Link
                className="text-primary hover:underline"
                to={`/analytics/branches/${r.branchId}${query}`}
              >
                {r.name}
              </Link>
              {r.hallsWithoutSchedule.length > 0 ? (
                <span className="block text-xs font-normal text-muted-foreground">
                  {fill(t.hallsWithoutSchedule, { halls: r.hallsWithoutSchedule.join(', ') })}
                </span>
              ) : null}
            </TableCell>
            <TableCell className="tabular-nums">{dash(r.availableHours)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.occupiedHours)}</TableCell>
            <TableCell className="tabular-nums">{dash(r.freeHours)}</TableCell>
            <TableCell className="tabular-nums">
              {r.loadPercent === null ? t.noDataShort : formatPercent(r.loadPercent)}
            </TableCell>
            <TableCell className="tabular-nums">{formatCount(r.groupCapacity)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.groupEnrollments)}</TableCell>
            <TableCell className="tabular-nums">{formatCount(r.freePlaces)}</TableCell>
            {withThreshold ? (
              <TableCell>
                {r.atOrAboveThreshold === null || r.atOrAboveThreshold === undefined ? (
                  '—'
                ) : (
                  <StatusBadge
                    label={r.atOrAboveThreshold ? t.aboveThreshold : t.belowThreshold}
                    tone={r.atOrAboveThreshold ? 'warning' : 'success'}
                  />
                )}
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </ScrollTable>
  );
}

export function RecommendationsList({
  items,
  branchNames,
}: {
  items: CapacityRecommendation[];
  branchNames: Map<string, string>;
}) {
  const t = useMessages().ad.capacity;
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{t.recommendationsEmpty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((r, i) => (
        <li
          key={`${r.code}-${r.branchId}-${r.hallId ?? r.groupId ?? i}`}
          className="surface p-3 text-sm"
        >
          <p className="font-medium">
            {t.codes[r.code]}
            {branchNames.get(r.branchId) ? ` · ${branchNames.get(r.branchId)}` : ''}
          </p>
          <p className="text-muted-foreground">
            {t.fact}: {r.fact}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Рейтинги мощности (ТЗ 2.5.5): резерв, ограничение роста, филиалы без данных, рекомендации из фактов. */
export function CapacityRankingView({ data, query }: { data: CapacityRanking; query: string }) {
  const t = useMessages().ad.capacity;
  const names = new Map<string, string>([
    ...data.largestReserve.map((r) => [r.branchId, r.name] as const),
    ...data.limitedByHallsOrTime.map((r) => [r.branchId, r.name] as const),
    ...data.noData.map((r) => [r.branchId, r.name] as const),
  ]);
  const thresholdApplied = data.loadThresholdPercent !== null;
  return (
    <div className="space-y-6">
      <section className="space-y-2" aria-label={t.largestReserve}>
        <h2 className="text-base font-semibold">{t.largestReserve}</h2>
        <RankingTable
          rows={data.largestReserve}
          label={t.largestReserve}
          withThreshold={false}
          query={query}
        />
      </section>
      <section className="space-y-2" aria-label={t.limited}>
        <h2 className="text-base font-semibold">{t.limited}</h2>
        {!thresholdApplied ? (
          <p className="text-sm text-muted-foreground">{t.thresholdPending}</p>
        ) : null}
        <RankingTable
          rows={data.limitedByHallsOrTime}
          label={t.limited}
          withThreshold={thresholdApplied}
          query={query}
        />
      </section>
      {data.noData.length > 0 ? (
        <section className="space-y-2" aria-label={t.noData}>
          <h2 className="text-base font-semibold">{t.noData}</h2>
          <p className="text-sm text-muted-foreground">{t.noDataHint}</p>
          <ul className="surface divide-y text-sm" data-testid="capacity-no-data">
            {data.noData.map((n) => (
              <li key={n.branchId} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                <span className="font-medium">{n.name}</span>
                <span className="text-muted-foreground">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="space-y-2" aria-label={t.recommendations}>
        <h2 className="text-base font-semibold">{t.recommendations}</h2>
        <RecommendationsList items={data.recommendations} branchNames={names} />
      </section>
      {data.rules.length > 0 ? (
        <section className="space-y-1" aria-label={t.rules}>
          <h2 className="text-sm font-medium">{t.rules}</h2>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {data.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
