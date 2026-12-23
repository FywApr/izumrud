import { DateField } from '@/components/common/DateField';
import type { BranchDetail } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Baby, Clock, Gauge, Info, Users } from 'lucide-react';
import { useState } from 'react';
import { LoadValue } from '@/components/branches/LoadValue';
import { IntegrationValue } from '@/components/children-parents/NotConnected';
import { ErrorState } from '@/components/common/ErrorState';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Label } from '@/components/ui/label';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { branchesApi } from '@/shared/api/branches-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { humanSourceLabel } from '@/shared/lib/source-label';

/**
 * Производственная мощность (ТЗ 2.1.16, 2.5.5): доступные часы — из графика залов, занятые —
 * из расписания групп, вместимость и записи — из групп и услуг. Без графика — «Нет данных».
 */
export function CapacityTab({ branch }: { branch: BranchDetail }) {
  const messages = useMessages();
  const m = messages.br.capacity;
  const [period, setPeriod] = useState(branch.period);
  // Пустая/неверная дата или перевёрнутый период — запрос не выполняется, показывается сообщение.
  const invalid = !period.from || !period.to || period.to < period.from;
  const capacity = useQuery({
    queryKey: ['branches', branch.id, 'capacity', period],
    queryFn: () => branchesApi.capacity(branch.id, period),
    placeholderData: keepPreviousData,
    enabled: !invalid,
  });
  const c = capacity.data;
  return (
    <div className="space-y-4">
      <div className="surface flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1">
          <Label htmlFor="cap-from">С</Label>
          <DateField
            clearable
            id="cap-from"
            value={period.from}
            onChange={(v) => setPeriod((p) => ({ ...p, from: v }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cap-to">По</Label>
          <DateField
            clearable
            id="cap-to"
            value={period.to}
            onChange={(v) => setPeriod((p) => ({ ...p, to: v }))}
          />
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Info className="size-3.5" aria-hidden />
          {m.formula}
        </p>
      </div>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          {messages.ad.filters.periodInvalid}
        </p>
      ) : capacity.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : capacity.error || !c ? (
        <ErrorState onRetry={() => void capacity.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="capacity-totals">
            <KpiCard
              icon={Clock}
              title={m.available}
              value={m.hours(c.totals.availableHours)}
              hint={`${m.activeHalls}: ${c.totals.activeHalls}`}
            />
            <KpiCard
              icon={Clock}
              title={m.occupied}
              value={m.hours(c.totals.occupiedHours)}
              tone="teal"
            />
            <KpiCard icon={Clock} title={m.free} value={m.hours(c.totals.freeHours)} tone="teal" />
            <KpiCard
              icon={Gauge}
              title={m.load}
              value={<LoadValue load={c.totals.load} />}
              tone="amber"
            />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-5">
            <KpiCard icon={Users} title={m.groups} value={c.groups.count} />
            <KpiCard icon={Users} title={m.capacity} value={c.groups.capacity} />
            <KpiCard
              icon={Users}
              title={m.enrollments}
              value={c.groups.enrollments}
              hint={m.enrollmentsHint}
            />
            <KpiCard icon={Baby} title={m.children} value={c.uniqueChildren} />
            <KpiCard icon={Users} title={m.freePlaces} value={c.groups.freePlaces} tone="teal" />
          </div>
          <PanelCard icon={Gauge} title={m.hallsTitle}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    {[m.hall, m.area, m.available, m.occupied, m.free, m.load].map((h) => (
                      <th key={h} className="py-2 pr-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {c.halls.map((h) => (
                    <tr
                      key={h.id}
                      className="border-t border-border/60"
                      data-testid="capacity-hall"
                    >
                      <td className="py-2 pr-3 font-medium">
                        {h.name}
                        {!h.availabilityDefined ? (
                          <span className="ml-2">
                            <StatusBadge label={m.scheduleNotSet} tone="warning" />
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {h.areaSqm ? `${Number(h.areaSqm)} м²` : '—'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{m.hours(h.availableHours)}</td>
                      <td className="py-2 pr-3 tabular-nums">{m.hours(h.occupiedHours)}</td>
                      <td className="py-2 pr-3 tabular-nums">{m.hours(h.freeHours)}</td>
                      <td className="py-2 pr-3">
                        <LoadValue load={h.load} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
          <PanelCard icon={Info} title={m.sources}>
            <ul className="space-y-2 text-sm">
              {c.sources.map((s) => (
                <li key={s.metric} className="flex flex-wrap items-start gap-2">
                  <StatusBadge
                    label={m.sourceStatus[s.status] ?? s.status}
                    tone={
                      s.status === 'REAL'
                        ? 'success'
                        : s.status === 'PARTIAL'
                          ? 'warning'
                          : 'neutral'
                    }
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{s.metric}</span>
                    {humanSourceLabel(s.source, messages)
                      ? ` — ${humanSourceLabel(s.source, messages)}`
                      : ''}
                    {s.note ? (
                      <span className="block text-xs text-muted-foreground">{s.note}</span>
                    ) : null}
                  </span>
                </li>
              ))}
              <li className="text-sm">
                {m.attendance}:{' '}
                <IntegrationValue value={c.attendance} render={(a) => a.rate ?? '—'} />
              </li>
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">
              {m.computedAt(formatDateTime(c.computedAt))}
            </p>
          </PanelCard>
        </>
      )}
    </div>
  );
}
