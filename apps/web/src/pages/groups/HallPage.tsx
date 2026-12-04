import { useQuery } from '@tanstack/react-query';
import { Ban, CalendarClock, CalendarRange, Clock } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { LessonSheet } from '@/components/schedule/LessonSheet';
import { LessonStatusBadge, SlotsSummary } from '@/components/schedule/schedule-ui';
import { addDaysIso, ruDate, shortDate } from '@/components/schedule/schedule-dates';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { scheduleApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

/**
 * Карточка зала (ТЗ 2.1.22): регулярная занятость, разовые и отменённые занятия, график
 * доступности, связанные группы и занятия вне графика. Зал — существующая сущность модуля «Филиалы».
 */
export function HallPage() {
  const { id = '' } = useParams();
  const m = useMessages().sch;
  const h = m.hall;
  const today = todayInAlmaty();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDaysIso(today, 13));
  const [openId, setOpenId] = useState<string | null>(null);
  const card = useQuery({
    queryKey: ['schedule', 'hall', id, from, to],
    queryFn: () => scheduleApi.hall(id, { from, to }),
  });
  if (card.isLoading) return <LoadingSkeleton variant="card" />;
  if (card.error || !card.data)
    return <ErrorState title="Зал не найден" description={card.error?.message} />;
  const d = card.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title={d.name}
        description={`${h.title} · ${d.branch.name}`}
        actions={
          <Button asChild variant="outline">
            <Link to={`/schedule?branchId=${d.branch.id}&hallId=${d.id}`}>{h.openSchedule}</Link>
          </Button>
        }
      />
      <section className="surface grid gap-3 p-4 text-sm sm:grid-cols-2" data-testid="hall-summary">
        <div>
          <p className="text-muted-foreground">{h.availability}</p>
          {d.availability ? (
            <ul>
              {d.availability.map((day) => (
                <li key={day.dayOfWeek}>
                  {m.days[day.dayOfWeek]}:{' '}
                  {day.intervals.map((i) => `${i.from}–${i.to}`).join(', ') || '—'}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-amber-700">{h.noAvailability}</p>
          )}
        </div>
        <div className="space-y-1">
          <p>
            <span className="text-muted-foreground">{h.area}: </span>
            {d.areaSqm ? `${d.areaSqm} м²` : '—'}
          </p>
          <p>
            <span className="text-muted-foreground">{h.purpose}: </span>
            {d.purpose ?? '—'}
          </p>
          <p className="text-xs text-muted-foreground">{h.rental}</p>
        </div>
      </section>
      <div className="grid gap-2 sm:grid-cols-2 lg:max-w-md">
        <div className="space-y-1">
          <Label htmlFor="hall-from" className="text-[11px] text-muted-foreground">
            {m.attendance.from}
          </Label>
          <Input
            id="hall-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="hall-to" className="text-[11px] text-muted-foreground">
            {m.attendance.to}
          </Label>
          <Input id="hall-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard icon={CalendarRange} title={h.regular} value={d.summary.regular} />
        <KpiCard icon={CalendarClock} title={h.oneOff} value={d.summary.oneOff} tone="sky" />
        <KpiCard icon={Ban} title={h.cancelled} value={d.summary.cancelled} tone="rose" />
        <KpiCard
          icon={Clock}
          title={h.occupied}
          value={
            <span className="text-xl">
              {d.summary.occupiedHours} / {d.summary.availableHours ?? m.noData}
            </span>
          }
          hint={h.available}
          tone="amber"
        />
      </div>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{h.groups}</h3>
        {d.groups.length === 0 ? (
          <EmptyState title="Групп нет" />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {d.groups.map((g) => (
              <li key={g.id} className="surface p-3 text-sm">
                <Link
                  to={`/groups/${g.id}`}
                  className="font-medium hover:text-primary hover:underline"
                >
                  {g.name}
                </Link>
                <span className="block text-xs text-muted-foreground">{g.coach}</span>
                <SlotsSummary slots={g.slots} className="text-xs" />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{h.outside}</h3>
        {d.outsideAvailability.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {d.availability ? h.noOutside : h.noAvailability}
          </p>
        ) : (
          <ul className="space-y-1 text-sm text-rose-700">
            {d.outsideAvailability.map((l) => (
              <li key={l.id}>
                {ruDate(l.date)} {l.startTime}–{l.endTime} · {l.title}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{h.lessons}</h3>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="hall-lessons">
          {d.lessons.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => setOpenId(l.id)}
                className="surface w-full p-3 text-left text-sm hover:bg-muted"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium tabular-nums">
                    {shortDate(l.date, m.days)} {l.startTime}–{l.endTime}
                  </span>
                  <LessonStatusBadge status={l.displayStatus} />
                </span>
                <span className="block break-words">{l.title}</span>
                <span className="block text-xs text-muted-foreground">{l.coach.fullName}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <LessonSheet lessonId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
