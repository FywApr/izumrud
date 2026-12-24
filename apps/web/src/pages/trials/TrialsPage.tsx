import { DateField } from '@/components/common/DateField';
import {
  PERMISSIONS,
  TRIAL_STATUS_LABELS,
  TRIAL_STATUSES,
  type TrialAnalyticsRow,
  type TrialBookingView,
  type TrialMetrics,
  type TrialStatus,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { TrialBookDialog } from '@/components/schedule/TrialBookDialog';
import { TrialFeedbackDialog } from '@/components/schedule/TrialFeedbackDialog';
import { FeedbackIcon } from '@/components/schedule/schedule-ui';
import { addDaysIso, ruDate } from '@/components/schedule/schedule-dates';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { accessBranchesApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { trialsApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import {
  Activity,
  CalendarCheck,
  Percent,
  ShoppingBag,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';

const ALL = '__all__';
const TONE: Record<TrialStatus, StatusTone> = {
  BOOKED: 'info',
  ATTENDED: 'success',
  NO_SHOW: 'danger',
  CANCELLED: 'neutral',
};

/** Пробные занятия (ТЗ 2.1.25–2.1.27). Лиды и воронка — во внешней CRM; здесь — записи и факты. */
export function TrialsPage() {
  const m = useMessages().sch;
  const t = m.trials;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'list';
  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.subtitle} />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === 'list') next.delete('tab');
          else next.set('tab', v);
          setParams(next, { replace: true });
        }}
      >
        <TabsList>
          <TabsTrigger value="list">{t.list}</TabsTrigger>
          {can(PERMISSIONS.TRIALS_ANALYTICS_READ) ? (
            <TabsTrigger value="analytics">{t.analytics}</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="list">
          <BookingsPanel initialBooking={params.get('booking')} />
        </TabsContent>
        {can(PERMISSIONS.TRIALS_ANALYTICS_READ) ? (
          <TabsContent value="analytics">
            <AnalyticsPanel />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}

function BookingsPanel({ initialBooking }: { initialBooking: string | null }) {
  const m = useMessages().sch;
  const t = m.trials;
  const { can } = useAuth();
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [status, setStatus] = useState<string>(ALL);
  const [from, setFrom] = useState(addDaysIso(today, -30));
  const [to, setTo] = useState(addDaysIso(today, 30));
  const [bookOpen, setBookOpen] = useState(false);
  const [feedbackFor, setFeedbackFor] = useState<string | null>(initialBooking);
  const list = useQuery({
    queryKey: ['trials', 'list', status, from, to],
    queryFn: () =>
      trialsApi.list({ status: status === ALL ? undefined : (status as TrialStatus), from, to }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => trialsApi.cancel(id, 'Отменено по просьбе родителя'),
    onSuccess: () => {
      toast.success(t.cancelled);
      void qc.invalidateQueries({ queryKey: ['trials'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const columns = useMemo<DataTableColumn<TrialBookingView>[]>(
    () => [
      {
        id: 'child',
        header: t.child,
        cell: ({ row }) => (
          <div className="min-w-36">
            <Link
              to={`/children/${row.original.child.id}`}
              className="font-medium hover:text-primary hover:underline"
            >
              {row.original.child.fullName}
            </Link>
            <span className="block text-[11px] text-muted-foreground">
              {t.attempt(row.original.attempt)}
            </span>
          </div>
        ),
      },
      {
        id: 'when',
        header: m.lesson.when,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {ruDate(row.original.lesson.date)} {row.original.lesson.startTime}
          </span>
        ),
      },
      {
        id: 'lesson',
        header: m.lesson.group,
        cell: ({ row }) => (
          <span className="min-w-32 break-words">
            {row.original.group?.name ?? t.modeSeparate} · {row.original.lesson.hall.name}
          </span>
        ),
      },
      { id: 'coach', header: m.lesson.coach, cell: ({ row }) => row.original.coach.fullName },
      { id: 'branch', header: m.calendar.branch, cell: ({ row }) => row.original.branch.name },
      {
        id: 'responsible',
        header: t.responsible,
        cell: ({ row }) => row.original.responsible?.fullName ?? '—',
      },
      {
        id: 'price',
        header: t.price,
        cell: ({ row }) => (
          <span className="min-w-24 tabular-nums" data-testid="trial-booking-price">
            {row.original.price ? formatMoney(row.original.price) : t.priceNone}
            {row.original.tariff ? (
              <span className="block text-[11px] text-muted-foreground">
                {row.original.tariff.name}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <StatusBadge
            label={TRIAL_STATUS_LABELS[row.original.status]}
            tone={TONE[row.original.status]}
          />
        ),
      },
      {
        id: 'feedback',
        header: m.attendance.feedback,
        cell: ({ row }) => (
          <Button
            size="icon"
            variant="ghost"
            aria-label={`${m.attendance.feedback}: ${row.original.child.fullName}`}
            onClick={() => setFeedbackFor(row.original.id)}
            data-testid="trial-feedback-open"
          >
            <FeedbackIcon value={row.original.feedback} />
          </Button>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{m.lesson.actions}</span>,
        cell: ({ row }) =>
          row.original.status === 'BOOKED' && can(PERMISSIONS.TRIALS_MANAGE) ? (
            <Button size="sm" variant="ghost" onClick={() => cancel.mutate(row.original.id)}>
              {t.cancelBooking}
            </Button>
          ) : row.original.status === 'ATTENDED' && can(PERMISSIONS.SERVICES_ENROLL) ? (
            <Button asChild size="sm" variant="ghost">
              <Link
                to={`/enrollments/new?childId=${row.original.child.id}&trialId=${row.original.id}`}
              >
                {t.enroll}
              </Link>
            </Button>
          ) : null,
      },
    ],
    [m, t, can, cancel],
  );
  return (
    <div className="space-y-3">
      <section
        className="surface grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
        aria-label="Фильтры"
      >
        <FilterSelect
          className="w-full lg:w-full lg:max-w-none"
          label={t.status}
          value={status}
          onChange={setStatus}
          options={[
            { value: ALL, label: m.all },
            ...TRIAL_STATUSES.map((s) => ({ value: s, label: TRIAL_STATUS_LABELS[s] })),
          ]}
        />
        <div className="space-y-1">
          <Label htmlFor="tr-from" className="text-[11px] text-muted-foreground">
            {m.attendance.from}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="tr-from"
            value={from}
            onChange={setFrom}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-to" className="text-[11px] text-muted-foreground">
            {m.attendance.to}
          </Label>
          <DateField className="h-12 rounded-xl" clearable id="tr-to" value={to} onChange={setTo} />
        </div>
        {can(PERMISSIONS.TRIALS_MANAGE) ? (
          <Button onClick={() => setBookOpen(true)} data-testid="trial-book">
            <UserPlus aria-hidden />
            {t.book}
          </Button>
        ) : null}
      </section>
      <DataTable
        columns={columns}
        data={list.data ?? []}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error}
        emptyTitle={t.empty}
        caption={t.list}
      />
      <TrialBookDialog
        open={bookOpen}
        onClose={() => setBookOpen(false)}
        onDone={() => void qc.invalidateQueries({ queryKey: ['trials'] })}
      />
      <TrialFeedbackDialog
        bookingId={feedbackFor}
        onClose={() => {
          setFeedbackFor(null);
          void qc.invalidateQueries({ queryKey: ['trials'] });
        }}
      />
    </div>
  );
}

function AnalyticsPanel() {
  const m = useMessages().sch;
  const t = m.trials;
  const today = todayInAlmaty();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState(ALL);
  const branches = useQuery({
    queryKey: ['access-branches', 'trials.analytics.read'],
    queryFn: () => accessBranchesApi.list('trials.analytics.read'),
  });
  const data = useQuery({
    queryKey: ['trials', 'analytics', from, to, branchId],
    queryFn: () =>
      trialsApi.analytics({ from, to, branchId: branchId === ALL ? undefined : branchId }),
  });
  const d = data.data;
  const metric = (k: keyof TrialMetrics, v: number | null) =>
    k === 'conversion' ? (v === null ? m.noData : `${v.toLocaleString('ru-RU')}%`) : String(v ?? 0);
  const cols: (keyof TrialMetrics)[] = [
    'bookings',
    'bookedChildren',
    'heldLessons',
    'attended',
    'noShow',
    'firstSales',
    'conversion',
  ];
  return (
    <div className="space-y-4">
      <section className="surface grid gap-2 p-3 sm:grid-cols-3" aria-label="Фильтры">
        <div className="space-y-1">
          <Label htmlFor="an-from" className="text-[11px] text-muted-foreground">
            {m.attendance.from}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="an-from"
            value={from}
            onChange={setFrom}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="an-to" className="text-[11px] text-muted-foreground">
            {m.attendance.to}
          </Label>
          <DateField className="h-12 rounded-xl" clearable id="an-to" value={to} onChange={setTo} />
        </div>
        <FilterSelect
          className="w-full lg:w-full lg:max-w-none"
          label={m.calendar.branch}
          value={branchId}
          onChange={setBranchId}
          options={[
            { value: ALL, label: m.all },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
      </section>
      {d ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="trial-kpis">
            <KpiCard icon={CalendarCheck} title={t.metrics.bookings} value={d.totals.bookings} />
            <KpiCard
              icon={Users}
              title={t.metrics.bookedChildren}
              value={d.totals.bookedChildren}
              tone="teal"
            />
            <KpiCard
              icon={Activity}
              title={t.metrics.heldLessons}
              value={d.totals.heldLessons}
              tone="sky"
            />
            <KpiCard icon={UserCheck} title={t.metrics.attended} value={d.totals.attended} />
            <KpiCard icon={UserX} title={t.metrics.noShow} value={d.totals.noShow} tone="rose" />
            <KpiCard
              icon={ShoppingBag}
              title={t.metrics.firstSales}
              value={d.totals.firstSales}
              tone="amber"
            />
            <KpiCard
              icon={Percent}
              title={t.metrics.conversion}
              value={<span className="text-xl">{metric('conversion', d.totals.conversion)}</span>}
              tone="amber"
            />
          </div>
          <section className="surface space-y-1 p-3 text-sm" aria-label={t.formula}>
            <h3 className="font-semibold">{t.formula}</h3>
            <p>
              <b>Числитель:</b> {d.formula.numerator}
            </p>
            <p>
              <b>Знаменатель:</b> {d.formula.denominator}
            </p>
            <p>{d.formula.repeatTrials}</p>
            {!d.formula.windowAgreed ? (
              <p className="text-amber-700">{t.windowNotAgreed(d.formula.windowDays)}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {t.notConnected}: {d.notConnected.join('; ')}
            </p>
          </section>
          {(
            [
              'byBranch',
              'byCoach',
              'byGroup',
              'byDirection',
              'byResponsible',
              'byAge',
              'byWeekday',
              'byTime',
            ] as const
          ).map((k) => (
            <Cut
              key={k}
              title={t.cuts[k] ?? k}
              rows={d[k]}
              cols={cols}
              metric={metric}
              labels={t.metrics}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

function Cut({
  title,
  rows,
  cols,
  metric,
  labels,
}: {
  title: string;
  rows: TrialAnalyticsRow[];
  cols: (keyof TrialMetrics)[];
  metric: (k: keyof TrialMetrics, v: number | null) => string;
  labels: Record<keyof TrialMetrics, string>;
}) {
  const columns = useMemo<DataTableColumn<TrialAnalyticsRow>[]>(
    () => [
      {
        id: 'label',
        header: title,
        cell: ({ row }) => (
          <span className="min-w-32 font-medium break-words">{row.original.label}</span>
        ),
      },
      ...cols.map((k) => ({
        id: k,
        header: labels[k],
        cell: ({ row }: { row: { original: TrialAnalyticsRow } }) => (
          <span className="tabular-nums">{metric(k, row.original[k])}</span>
        ),
      })),
    ],
    [title, cols, metric, labels],
  );
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(r) => r.key}
        emptyTitle="Нет данных"
        caption={title}
      />
    </section>
  );
}
