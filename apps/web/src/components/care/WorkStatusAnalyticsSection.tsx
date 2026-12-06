import type { WorkStatusAnalytics, WorkStatusDefinitionView } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { workStatusesApi } from '@/shared/api/care-api';
import { accessBranchesApi } from '@/shared/api/children-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { WorkStatusChip } from './WorkStatusChip';

const ALL = '__all__';
const AUTO = '__auto__';

const MONTH_FORMAT = new Intl.DateTimeFormat('ru-RU', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Almaty',
});

/** «2026-01» → «Январь 2026». Нераспознанное значение возвращается как есть. */
function monthLabel(value: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15, 12));
  if (Number.isNaN(date.getTime())) return value;
  const text = MONTH_FORMAT.format(date).replace(/\s*г\.$/, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function countOf(statuses: { statusId: string; count: number }[], id: string) {
  return statuses.find((s) => s.statusId === id)?.count ?? 0;
}

function Matrix({
  caption,
  firstHeader,
  columns,
  rows,
}: {
  caption: string;
  firstHeader: string;
  columns: Pick<WorkStatusDefinitionView, 'id' | 'name' | 'color'>[];
  rows: { key: string; label: string; statuses: { statusId: string; count: number }[] }[];
}) {
  const m = useMessages().care.workStatuses.analytics;
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{caption}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-muted/50 text-left text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {firstHeader}
                </th>
                {columns.map((c) => (
                  <th key={c.id} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                    {c.name}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {m.total}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.label}
                  </th>
                  {columns.map((c) => (
                    <td key={c.id} className="px-3 py-2 tabular-nums">
                      {countOf(r.statuses, c.id)}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right font-medium tabular-nums">
                    {r.statuses.reduce((a, s) => a + s.count, 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="rounded-xl border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value ?? '—'}</dd>
    </div>
  );
}

/** Аналитика рабочих статусов (Замечания 30.11, 1.8): статусы, филиалы, администраторы, динамика, «Не ходит». */
export function WorkStatusAnalyticsSection({
  definitions,
}: {
  definitions: WorkStatusDefinitionView[];
}) {
  const m = useMessages().care.workStatuses.analytics;
  const [branchId, setBranchId] = useState(ALL);
  const [notAttending, setNotAttending] = useState(AUTO);
  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.CLIENT_WORK_MANAGE],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.CLIENT_WORK_MANAGE),
  });
  const analytics = useQuery<WorkStatusAnalytics, ApiError>({
    queryKey: ['work-statuses', 'analytics', branchId, notAttending],
    queryFn: () =>
      workStatusesApi.analytics({
        branchId: branchId === ALL ? undefined : branchId,
        notAttendingStatusId: notAttending === AUTO ? undefined : notAttending,
      }),
  });
  const data = analytics.data;
  const columns = (data?.byStatus ?? []).map((s) => ({ id: s.id, name: s.name, color: s.color }));
  const na = data?.notAttending;
  const monthlyEmpty = (data?.monthly ?? []).every((x) => x.statuses.every((s) => s.count === 0));
  const maxMonthly = Math.max(
    1,
    ...(data?.monthly ?? []).map((x) => x.statuses.reduce((a, s) => a + s.count, 0)),
  );
  return (
    <section aria-labelledby="ws-analytics" className="surface min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h2 id="ws-analytics" className="text-lg font-semibold">
          {m.title}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{m.branch}</Label>
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="w-full sm:w-56" aria-label={m.branch}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{m.allBranches}</SelectItem>
                {(branches.data ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{m.notAttendingStatus}</Label>
            <Select value={notAttending} onValueChange={setNotAttending}>
              <SelectTrigger className="w-full sm:w-56" aria-label={m.notAttendingStatus}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>«Не ходит»</SelectItem>
                {definitions.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {analytics.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {analytics.isError ? (
        <ErrorState
          title={m.loadError}
          requestId={analytics.error.requestId}
          onRetry={() => void analytics.refetch()}
        />
      ) : null}
      {data ? (
        <div className="space-y-6" data-testid="ws-analytics">
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{m.byStatus}</h3>
            {data.byStatus.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m.empty}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {data.byStatus.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 rounded-xl border px-3 py-2">
                    <WorkStatusChip status={s} />
                    <span className="font-semibold tabular-nums">{s.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Matrix
            caption={m.byBranch}
            firstHeader={m.branch}
            columns={columns}
            rows={data.byBranch.map((b) => ({
              key: b.branchId,
              label: b.branchName,
              statuses: b.statuses,
            }))}
          />
          <Matrix
            caption={m.byAdministrator}
            firstHeader={m.byAdministrator}
            columns={columns}
            rows={data.byAdministrator.map((a) => ({
              key: a.administrator?.id ?? 'none',
              label: a.administrator?.fullName ?? m.noAdministrator,
              statuses: a.statuses,
            }))}
          />
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{m.monthly}</h3>
            {monthlyEmpty ? (
              <p className="text-sm text-muted-foreground" data-testid="ws-monthly-empty">
                {m.monthlyEmpty}
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <caption className="sr-only">{m.monthly}</caption>
                  <thead className="bg-muted/50 text-left text-xs">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">
                        {m.month}
                      </th>
                      {columns.map((c) => (
                        <th
                          key={c.id}
                          scope="col"
                          className="px-3 py-2 font-medium whitespace-nowrap"
                        >
                          {c.name}
                        </th>
                      ))}
                      <th scope="col" className="min-w-24 px-3 py-2 font-medium">
                        {m.total}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.monthly.map((row) => {
                      const total = row.statuses.reduce((a, s) => a + s.count, 0);
                      return (
                        <tr key={row.month} className="border-t">
                          <th
                            scope="row"
                            className="px-3 py-2 text-left font-medium whitespace-nowrap"
                          >
                            {monthLabel(row.month)}
                          </th>
                          {columns.map((c) => (
                            <td key={c.id} className="px-3 py-2 tabular-nums">
                              {countOf(row.statuses, c.id)}
                            </td>
                          ))}
                          <td className="px-3 py-2">
                            <span className="flex items-center gap-2">
                              <span
                                aria-hidden
                                className="h-2 rounded bg-primary/60"
                                style={{ width: `${Math.round((total / maxMonthly) * 64)}px` }}
                              />
                              <span className="tabular-nums">{total}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">{m.notAttending}</h3>
            {na && na.statusId === null ? (
              <p className="text-sm text-muted-foreground">{m.noNotAttending}</p>
            ) : null}
            <dl
              className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-6"
              data-testid="ws-not-attending"
            >
              <Stat label={m.closedCases} value={na?.closedCases ?? 0} />
              <Stat label={m.avgDays} value={na?.avgDays ?? null} />
              <Stat label={m.maxDays} value={na?.maxDays ?? null} />
              <Stat label={m.openCases} value={na?.openCases ?? 0} />
              <Stat label={m.openAvgDays} value={na?.openAvgDays ?? null} />
              <Stat label={m.openMaxDays} value={na?.openMaxDays ?? null} />
            </dl>
          </section>
        </div>
      ) : null}
    </section>
  );
}
