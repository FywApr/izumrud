import { PERMISSIONS, type HomeSummary, type HomeWidgetKey } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ApiError } from '@/shared/api/errors';
import { homeApi } from '@/shared/api/home-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime, formatMoney } from '@/shared/lib/format';

/** Плитка-счётчик со ссылкой в рабочий раздел. */
function StatLink({
  to,
  label,
  value,
  hint,
  testId,
}: {
  to: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  testId?: string;
}) {
  return (
    <Link
      to={to}
      data-testid={testId}
      className="group flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex items-start justify-between gap-2 text-sm text-muted-foreground">
        <span className="break-words">{label}</span>
        <ArrowRight
          className="mt-0.5 size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </span>
      <span className="text-2xl font-semibold tabular-nums break-words">{value}</span>
      {hint ? <span className="text-xs break-words text-muted-foreground">{hint}</span> : null}
    </Link>
  );
}

function WidgetSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} data-testid={`widget-${id}`}>
      <Card>
        <CardHeader>
          <CardTitle id={id} className="text-base">
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">{children}</CardContent>
      </Card>
    </section>
  );
}

function MopWidget({ data }: { data: NonNullable<HomeSummary['mop']> }) {
  const t = useMessages().home.mop;
  return (
    <WidgetSection id="home-mop" title={t.title}>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatLink
          to="/children?trial=NOT_BOOKED"
          label={t.notBooked}
          value={data.notBooked}
          hint={t.notBookedHint}
          testId="home-not-booked"
        />
        {data.awaitingPayment ? (
          <StatLink
            to="/finance?tab=awaiting&mine=1"
            label={t.awaiting}
            value={t.awaitingCount.replace('{n}', String(data.awaitingPayment.count))}
            hint={`${formatMoney(data.awaitingPayment.amount)} · ${t.awaitingHint}`}
            testId="home-awaiting"
          />
        ) : null}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">{t.trialsTitle}</h3>
        {data.upcomingTrials.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="home-trials-empty">
            {t.trialsEmpty}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-border/60 rounded-lg border" data-testid="home-trials">
              {data.upcomingTrials.map((trial) => (
                <li key={trial.bookingId} className="px-3 py-2 text-sm">
                  <Link
                    to={`/children/${trial.child.id}`}
                    className="font-medium hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-label={t.trialLink.replace('{name}', trial.child.fullName)}
                  >
                    {trial.child.fullName}
                  </Link>
                  <span className="block text-xs text-muted-foreground">
                    {formatDateTime(trial.startsAt)} · {trial.branch.name} ·{' '}
                    {trial.group?.name ?? t.noGroup}
                  </span>
                </li>
              ))}
            </ul>
            {data.upcomingTrialsTotal > data.upcomingTrials.length ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t.trialsMore
                  .replace('{shown}', String(data.upcomingTrials.length))
                  .replace('{total}', String(data.upcomingTrialsTotal))}
              </p>
            ) : null}
          </>
        )}
      </div>
    </WidgetSection>
  );
}

function AdminWidget({ data }: { data: NonNullable<HomeSummary['admin']> }) {
  const t = useMessages().home.admin;
  return (
    <WidgetSection id="home-admin" title={t.title}>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatLink
          to="/finance?tab=debtors"
          label={t.debtors}
          value={data.debtors.count}
          hint={t.debtorsHint.replace('{amount}', formatMoney(data.debtors.amount))}
          testId="home-debtors"
        />
        {data.renewalsDue !== null ? (
          <StatLink
            to="/enrollments/registry?ending=1"
            label={t.renewals}
            value={data.renewalsDue}
            hint={t.renewalsHint}
            testId="home-renewals"
          />
        ) : null}
      </div>
    </WidgetSection>
  );
}

function ManagerWidget({ data }: { data: NonNullable<HomeSummary['manager']> }) {
  const t = useMessages().home.manager;
  const links = [
    data.kpi && { to: '/analytics/dashboard', label: t.dashboard, hint: t.dashboardHint },
    data.reports && { to: '/reports', label: t.reports, hint: t.reportsHint },
    data.employees && { to: '/analytics/employees', label: t.employees, hint: t.employeesHint },
  ].filter((l): l is { to: string; label: string; hint: string } => Boolean(l));
  if (links.length === 0) return null;
  return (
    <WidgetSection id="home-manager" title={t.title}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {links.map((l, i) => (
          <Link
            key={l.to}
            to={l.to}
            className={`group flex flex-col gap-1 rounded-xl border p-4 transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
              i === 0 ? 'border-primary/40 bg-accent/30 sm:col-span-2 xl:col-span-1' : 'bg-card'
            }`}
          >
            <span className="flex items-center justify-between gap-2 text-sm font-semibold">
              {l.label}
              <ArrowRight className="size-4 shrink-0" aria-hidden />
            </span>
            <span className="text-xs text-muted-foreground">{l.hint}</span>
          </Link>
        ))}
      </div>
    </WidgetSection>
  );
}

function AccountingWidget({ data }: { data: NonNullable<HomeSummary['accounting']> }) {
  const m = useMessages();
  const t = m.home.accounting;
  const { can } = useAuth();
  return (
    <WidgetSection id="home-accounting" title={t.title}>
      {data.hasAssignments ? null : (
        <p
          role="status"
          className="text-sm text-muted-foreground"
          data-testid="home-no-assignments"
        >
          <strong className="font-medium text-foreground">{m.home.mine.noAssignments}.</strong>{' '}
          {can(PERMISSIONS.TASKS_CONFIGURE) ? (
            <Link
              to="/settings/task-settings"
              className="text-primary underline-offset-2 hover:underline"
            >
              {m.home.mine.settingsLink}
            </Link>
          ) : null}
        </p>
      )}
      {data.assignedCoaches.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t.coaches.replace('{names}', data.assignedCoaches.map((c) => c.fullName).join(', '))}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatLink
          to="/tasks"
          label={t.tasks}
          value={data.tasks.open}
          hint={t.tasksOverdue.replace('{n}', String(data.tasks.overdue))}
          testId="home-acc-tasks"
        />
        {data.recalculations ? (
          <StatLink
            to="/finance?tab=recalcs"
            label={t.recalculations}
            value={data.recalculations.pending}
            testId="home-acc-recalcs"
          />
        ) : null}
        {data.transfers ? (
          <StatLink
            to="/enrollments/transfers?mine=1"
            label={t.transfers}
            value={data.transfers.last30Days}
            testId="home-acc-transfers"
          />
        ) : null}
        {data.voucherChildren !== null ? (
          <StatLink
            to="/children?mine=1"
            label={t.voucherChildren}
            value={data.voucherChildren}
            testId="home-acc-voucher"
          />
        ) : null}
      </div>
    </WidgetSection>
  );
}

function renderWidget(key: HomeWidgetKey, s: HomeSummary): ReactNode {
  switch (key) {
    case 'MOP':
      return s.mop ? <MopWidget key={key} data={s.mop} /> : null;
    case 'ADMIN':
      return s.admin ? <AdminWidget key={key} data={s.admin} /> : null;
    case 'MANAGER':
      return s.manager ? <ManagerWidget key={key} data={s.manager} /> : null;
    case 'ACCOUNTING':
      return s.accounting ? <AccountingWidget key={key} data={s.accounting} /> : null;
  }
}

/**
 * Главная под роль (Д5): блоки приходят с сервера по разрешениям пользователя и выводятся в порядке
 * `widgets`. Пустые блоки (`null`) скрыты; показатели — только реальные данные.
 */
export function HomeWidgets() {
  const m = useMessages();
  const q = useQuery<HomeSummary, ApiError>({
    queryKey: ['home', 'summary'],
    queryFn: homeApi.summary,
    staleTime: 30_000,
  });
  if (q.isLoading) return <LoadingSkeleton variant="card" />;
  if (q.error) {
    return (
      <ErrorState
        title={m.home.loadError}
        error={q.error}
        requestId={q.error.requestId}
        onRetry={() => void q.refetch()}
      />
    );
  }
  const summary = q.data;
  if (!summary) return null;
  const blocks = summary.widgets.map((w) => renderWidget(w, summary)).filter(Boolean);
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-4" aria-label={m.home.widgetsLabel} data-testid="home-widgets">
      {blocks}
    </div>
  );
}
