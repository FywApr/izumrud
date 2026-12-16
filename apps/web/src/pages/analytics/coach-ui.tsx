import {
  COACH_ATTENTION_REASON_LABELS,
  EMPLOYEE_DOCUMENT_TYPE_LABELS,
  PERMISSIONS,
  type CoachAttentionReason,
  type CoachDashboard,
  type MetricStatus,
  type RetentionMetric,
} from '@izumrud/shared';
import {
  Award,
  CalendarCheck,
  CalendarClock,
  CalendarX,
  ClipboardList,
  ExternalLink,
  Gauge,
  Layers,
  Receipt,
  Repeat,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { KpiCard } from '@/components/common/KpiCard';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney, formatPercent } from '@/shared/lib/format';
import { MetricValue } from './analytics-ui';
import { fill, useChurnText, useMetricText } from './analytics-utils';

/** Нейтральные причины (нет данных) — серым, остальные — как предупреждение. */
const NEUTRAL_REASONS: readonly CoachAttentionReason[] = ['RETENTION_NO_DATA'];

/** Причины зоны внимания с сервера (ТЗ 2.3.9) — бейджами; пусто — «замечаний нет». */
export function AttentionBadges({
  reasons,
  emptyText,
}: {
  reasons: CoachAttentionReason[];
  emptyText?: string;
}) {
  const t = useMessages().an.coaches;
  if (reasons.length === 0)
    return <span className="text-muted-foreground">{emptyText ?? t.ok}</span>;
  return (
    <ul className="flex flex-wrap gap-1" aria-label={t.attentionList} data-testid="attention">
      {reasons.map((r) => (
        <li key={r}>
          <Badge
            variant={NEUTRAL_REASONS.includes(r) ? 'secondary' : 'destructive'}
            data-reason={r}
          >
            {COACH_ATTENTION_REASON_LABELS[r]}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** Удержание и отметка цели организации (meetsTarget с сервера; null — без отметки). */
export function RetentionCell({ retention }: { retention: RetentionMetric }) {
  const t = useMessages().an.coaches;
  const mt = useMetricText();
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span>{mt.percent(retention)}</span>
      {retention.meetsTarget !== null ? (
        <Badge
          variant={retention.meetsTarget ? 'secondary' : 'destructive'}
          title={fill(t.target, { p: retention.targetPercent })}
        >
          {retention.meetsTarget ? t.meets : t.notMeets}
        </Badge>
      ) : null}
    </span>
  );
}

function Section({
  title,
  children,
  action,
  testId,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <section className="min-w-0 space-y-2" aria-label={title} data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function SectionLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden />
    </Link>
  );
}

const CERT_BADGE: Record<
  'VALID' | 'EXPIRING' | 'EXPIRED' | 'MISSING',
  'secondary' | 'destructive' | 'outline'
> = {
  VALID: 'secondary',
  EXPIRING: 'outline',
  EXPIRED: 'destructive',
  MISSING: 'destructive',
};

const RANKS_ANY = [
  PERMISSIONS.RANKS_APPLICATIONS_CREATE,
  PERMISSIONS.RANKS_APPLICATIONS_READ,
  PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
] as const;

export interface QuickAction {
  key: string;
  to: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
}

/**
 * Индивидуальный дашборд тренера (ТЗ 2.3.8): показатели, группы с загрузкой, занятия, разряды,
 * справки (только статусы), задачи, ссылка на зарплату (без сумм). Общий для страницы руководства
 * и «Моего дашборда».
 */
export function CoachDashboardView({
  data,
  self = false,
  quickActions,
}: {
  data: CoachDashboard;
  /** Свой дашборд: ссылки ведут на «мои» разделы. */
  self?: boolean;
  quickActions?: QuickAction[];
}) {
  const m = useMessages();
  const t = m.an.coaches;
  const mt = useMetricText();
  const churnText = useChurnText();
  const { can } = useAuth();
  const c = data.metrics;
  const pct = (x: { status: MetricStatus; percent: string | null }) => (
    <MetricValue value={mt.percent(x)} ok={mt.isValue(x.status, x.percent)} />
  );
  const count = (n: number) => <MetricValue value={String(n)} ok />;
  const retentionBelow = c.retention.meetsTarget === false;

  const payrollTo =
    data.payroll.link === 'OWN' && can(PERMISSIONS.PAYROLL_READ_OWN)
      ? { to: '/me/payslips', label: t.payrollOwn }
      : data.payroll.link === 'MANAGE'
        ? { to: '/payroll', label: t.payrollManage }
        : null;
  const canTasks = self || can(PERMISSIONS.TASKS_READ);
  const canGroups = can(PERMISSIONS.GROUPS_READ) || can(PERMISSIONS.SCHEDULE_READ_OWN);

  return (
    <div className="space-y-6">
      {c.attention.length > 0 ? (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm"
        >
          <p className="font-medium">{t.attention}</p>
          <AttentionBadges reasons={c.attention} />
        </div>
      ) : null}

      {quickActions && quickActions.length > 0 ? (
        <Section title={t.sections.quickActions} testId="quick-actions">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {quickActions.map((a) => (
              <li key={a.key}>
                <Link
                  to={a.to}
                  className="surface flex h-full min-h-12 items-center gap-3 p-3 text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <a.icon className="size-5 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0">
                    <span className="block">{a.label}</span>
                    {a.hint ? (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {a.hint}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title={t.sections.metrics}>
        <p className="text-sm text-muted-foreground">
          {fill(t.targetNote, { p: data.retentionTargetPercent })}
        </p>
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-testid="coach-kpis">
          <KpiCard icon={Users} title={t.colChildren} value={count(c.children)} />
          <KpiCard icon={Layers} tone="teal" title={t.colGroups} value={count(c.groups)} />
          <KpiCard
            icon={CalendarCheck}
            tone="sky"
            title={t.colAttendance}
            value={pct(c.attendance)}
            hint={
              c.attendance.numerator !== null && c.attendance.denominator !== null
                ? fill(t.attendanceCounts, {
                    n: c.attendance.numerator,
                    d: c.attendance.denominator,
                  })
                : undefined
            }
          />
          <KpiCard icon={Repeat} tone="teal" title={t.colRenewal} value={pct(c.renewal)} />
          <KpiCard
            icon={ShieldCheck}
            tone={retentionBelow ? 'rose' : 'emerald'}
            title={t.colRetention}
            value={pct(c.retention)}
            hint={
              c.retention.meetsTarget === null
                ? fill(t.target, { p: c.retention.targetPercent })
                : `${c.retention.meetsTarget ? t.meets : t.notMeets} · ${fill(t.target, { p: c.retention.targetPercent })}`
            }
          />
          <KpiCard
            icon={TrendingDown}
            tone="rose"
            title={t.colChurn}
            value={
              <MetricValue
                value={churnText(c.churn)}
                ok={mt.isValue(c.churn.status, c.churn.percent)}
              />
            }
          />
          <KpiCard
            icon={Gauge}
            tone="sky"
            title={t.load}
            value={pct(data.load)}
            hint={
              data.load.numerator !== null && data.load.denominator !== null
                ? fill(t.loadCounts, { n: data.load.numerator, d: data.load.denominator })
                : undefined
            }
          />
          <KpiCard
            icon={Sparkles}
            tone="amber"
            title={t.trialsBookings}
            value={count(c.trials.bookings)}
            hint={`${t.trialsAttended}: ${c.trials.attended} · ${t.trialsNoShow}: ${c.trials.noShow}`}
          />
          {data.financeVisible && c.debts ? (
            <>
              <KpiCard
                icon={Wallet}
                tone="rose"
                title={t.debtChildren}
                value={count(c.debts.children)}
              />
              <KpiCard
                icon={Wallet}
                tone="rose"
                title={t.debtAmount}
                value={<MetricValue value={formatMoney(c.debts.amount)} ok />}
              />
            </>
          ) : null}
          {data.financeVisible && c.turnover ? (
            <KpiCard
              icon={Receipt}
              tone="amber"
              title={t.colTurnover}
              value={
                <MetricValue
                  value={
                    mt.isValue(c.turnover.status, c.turnover.amount)
                      ? formatMoney(c.turnover.amount)
                      : mt.count({ status: c.turnover.status, value: null })
                  }
                  ok={mt.isValue(c.turnover.status, c.turnover.amount)}
                />
              }
            />
          ) : null}
        </div>
      </Section>

      <Section title={t.sections.groups} testId="coach-groups">
        {data.groups.length === 0 ? (
          <EmptyState title={t.groupsEmpty} />
        ) : (
          <div className="surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t.colGroup}</TableHead>
                  <TableHead scope="col">{t.colBranch}</TableHead>
                  <TableHead scope="col">{t.colRoster}</TableHead>
                  <TableHead scope="col">{t.colFree}</TableHead>
                  <TableHead scope="col">{t.colFill}</TableHead>
                  <TableHead scope="col">{t.colAttendance}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.groups.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="min-w-48 font-medium whitespace-normal">
                      {canGroups ? (
                        <Link
                          to={`/groups/${g.id}`}
                          className="text-primary underline-offset-2 hover:underline"
                        >
                          {g.name}
                        </Link>
                      ) : (
                        g.name
                      )}
                    </TableCell>
                    <TableCell>{g.branch.name}</TableCell>
                    <TableCell className="tabular-nums">
                      {g.children} / {g.capacity}
                    </TableCell>
                    <TableCell className="tabular-nums">{g.freePlaces}</TableCell>
                    <TableCell className="tabular-nums">
                      {g.fillPercent === null ? m.an.noData : formatPercent(g.fillPercent)}
                    </TableCell>
                    <TableCell className="tabular-nums">{mt.percent(g.attendance)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <div className="grid gap-6 2xl:grid-cols-2">
        <Section title={t.sections.lessons} testId="coach-lessons">
          <div className="grid grid-cols-3 gap-3">
            <KpiCard icon={CalendarCheck} title={t.lessonsHeld} value={count(data.lessons.held)} />
            <KpiCard
              icon={CalendarClock}
              tone="sky"
              title={t.lessonsUpcoming}
              value={count(data.lessons.upcoming)}
            />
            <KpiCard
              icon={CalendarX}
              tone="rose"
              title={t.lessonsCancelled}
              value={count(data.lessons.cancelled)}
            />
          </div>
        </Section>

        <Section
          title={t.sections.ranks}
          testId="coach-ranks"
          action={
            RANKS_ANY.some((p) => can(p)) ? (
              <SectionLink to="/ranks">{t.ranksOpen}</SectionLink>
            ) : null
          }
        >
          <div className="grid grid-cols-3 gap-3">
            <KpiCard
              icon={Award}
              tone="amber"
              title={t.ranksSubmitted}
              value={count(data.ranks.submitted)}
            />
            <KpiCard
              icon={Award}
              tone="emerald"
              title={t.ranksAssigned}
              value={count(data.ranks.assigned)}
            />
            <KpiCard
              icon={Award}
              tone="sky"
              title={t.ranksPending}
              value={count(data.ranks.pending)}
            />
          </div>
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        {data.certificates.visible && data.certificates.items ? (
          <Section title={t.sections.certificates} testId="coach-certificates">
            <div className="surface overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t.certType}</TableHead>
                    <TableHead scope="col">{t.certStatus}</TableHead>
                    <TableHead scope="col">{t.certValidUntil}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.certificates.items.map((x) => (
                    <TableRow key={x.type}>
                      <TableCell className="min-w-44 whitespace-normal">
                        {EMPLOYEE_DOCUMENT_TYPE_LABELS[x.type]}
                      </TableCell>
                      <TableCell>
                        <Badge variant={CERT_BADGE[x.status]}>{t.certStatuses[x.status]}</Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {formatDate(x.validUntil, { timeZone: 'UTC' })}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">{t.certHint}</p>
          </Section>
        ) : null}

        <Section
          title={t.sections.tasks}
          testId="coach-tasks"
          action={
            data.tasks && canTasks ? <SectionLink to="/tasks">{t.tasksOpenList}</SectionLink> : null
          }
        >
          {data.tasks ? (
            <div className="grid grid-cols-2 gap-3">
              <KpiCard icon={ClipboardList} title={t.tasksOpen} value={count(data.tasks.open)} />
              <KpiCard
                icon={ClipboardList}
                tone="rose"
                title={t.tasksOverdue}
                value={count(data.tasks.overdue)}
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.tasksNoAccount}</p>
          )}
        </Section>

        {payrollTo ? (
          <Section title={t.sections.payroll} testId="coach-payroll">
            <div className="surface flex flex-wrap items-center justify-between gap-2 p-4">
              <p className="text-sm text-muted-foreground">{t.payrollHint}</p>
              <SectionLink to={payrollTo.to}>{payrollTo.label}</SectionLink>
            </div>
          </Section>
        ) : null}
      </div>
    </div>
  );
}
