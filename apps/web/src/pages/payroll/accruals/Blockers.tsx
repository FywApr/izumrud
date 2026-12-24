import type { PayrollPeriodView, PayrollWarning } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PERMISSIONS } from '@izumrud/shared';
import { catalogApi } from '@/shared/api/enrollments-api';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useAuth } from '@/shared/auth/auth-context';
import { formatMoney } from '@/shared/lib/format';
import { useMessages } from '@/shared/i18n';
import { settingsHref } from './accruals-utils';

const LIMIT = 20;
const COLLAPSED = 5;

interface WarningGroup {
  key: string;
  code: string;
  message: string;
  count: number;
  coachIds: string[];
  first: PayrollWarning;
}

/** Блокеры утверждения: предупреждения запуска и ведомости с нерешёнными строками, со ссылками на исправление. */
export function Blockers({
  organizationId,
  month,
  period,
  onOpenStatement,
}: {
  organizationId: string;
  month: string;
  period: PayrollPeriodView;
  onOpenStatement: (id: string) => void;
}) {
  const m = useMessages().pay.acc;
  const { can } = useAuth();
  const canSettings = can(PERMISSIONS.PAYROLL_SETTINGS_READ);
  const warnings = (period.currentRun?.warnings ?? []).filter((w) => w.severity === 'BLOCKING');
  const hasUnresolved = period.unresolvedCount > 0;
  const list = useQuery({
    queryKey: ['payroll-calc', 'blockers', organizationId, month, period.currentRunId],
    queryFn: () =>
      payrollCalcApi.statements(month, { organizationId, status: 'UNRESOLVED', pageSize: LIMIT }),
    enabled: hasUnresolved,
  });
  // Одинаковые предупреждения (например, «тренер не связан с карточкой сотрудника») показываются
  // одной строкой с числом и списком тренеров, а не повторяются десятки раз.
  const groups: WarningGroup[] = [];
  for (const w of warnings) {
    const key = `${w.code}|${w.message}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, code: w.code, message: w.message, count: 0, coachIds: [], first: w };
      groups.push(g);
    }
    g.count += 1;
    if (w.coachId && !g.coachIds.includes(w.coachId)) g.coachIds.push(w.coachId);
  }
  const needCoachNames = groups.some((g) => g.coachIds.length > 0);
  const coaches = useQuery({
    queryKey: ['catalog', 'coaches', 'all-for-blockers', organizationId],
    queryFn: () => catalogApi.coaches({ includeArchived: true }),
    enabled: needCoachNames,
    staleTime: 60_000,
  });
  const coachName = new Map((coaches.data ?? []).map((c) => [c.id, c.fullName]));
  if (!hasUnresolved && warnings.length === 0) {
    return period.currentRunId ? (
      <p className="text-sm text-muted-foreground" data-testid="blockers-none">
        {m.blockers.none}
      </p>
    ) : null;
  }
  return (
    <div
      className="space-y-2 rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 text-sm"
      data-testid="blockers"
    >
      <h3 className="font-medium">{m.blockers.title}</h3>
      <p className="text-muted-foreground">{m.blockers.hint}</p>
      {canSettings ? (
        <p className="flex flex-wrap gap-3">
          <Link
            className="text-primary underline-offset-2 hover:underline"
            to={settingsHref('rates')}
          >
            {m.settingsLinks.rates}
          </Link>
          <Link
            className="text-primary underline-offset-2 hover:underline"
            to={settingsHref('payTerms')}
          >
            {m.settingsLinks.payTerms}
          </Link>
        </p>
      ) : null}
      {groups.length > 0 ? (
        <ul className="list-disc space-y-1.5 pl-5" data-testid="blocker-groups">
          {groups.map((g) => (
            <li key={g.key} className="break-words">
              {g.message}
              {g.count > 1 ? (
                <span className="text-muted-foreground" data-testid="blocker-count">
                  {' '}
                  · {m.blockers.times(g.count)}
                </span>
              ) : null}
              {g.code === 'CORRECTION_STALE' &&
              g.first.params?.oldValue &&
              g.first.params.newValue ? (
                <span className="text-muted-foreground" data-testid="stale-values">
                  {' '}
                  (
                  {m.blockers.staleValues(
                    formatMoney(g.first.params.oldValue),
                    formatMoney(g.first.params.newValue),
                  )}
                  )
                </span>
              ) : null}
              {g.coachIds.length > 0 ? (
                <CoachList
                  ids={g.coachIds}
                  names={coachName}
                  loading={coaches.isPending}
                  canOpenEmployees={can(PERMISSIONS.EMPLOYEES_READ)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {hasUnresolved ? (
        <div>
          <h4 className="font-medium">{m.blockers.statements}</h4>
          {list.isPending ? <p className="text-muted-foreground">…</p> : null}
          {list.isError ? (
            <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
              {m.common.retry}
            </Button>
          ) : null}
          <ul className="space-y-1">
            {list.data?.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <span className="break-words">{s.employeeName}</span>
                <span className="text-muted-foreground">
                  {m.blockers.unresolvedLines(s.unresolvedCount)}
                </span>
                <Button
                  size="sm"
                  variant="link"
                  className="h-auto p-0"
                  aria-label={m.blockers.openFor(s.employeeName)}
                  onClick={() => onOpenStatement(s.id)}
                >
                  {m.blockers.openStatement}
                </Button>
              </li>
            ))}
          </ul>
          {list.data && list.data.meta.total > LIMIT ? (
            <p className="text-muted-foreground">{m.blockers.moreStatements(LIMIT)}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CoachList({
  ids,
  names,
  loading,
  canOpenEmployees,
}: {
  ids: string[];
  names: Map<string, string>;
  loading: boolean;
  canOpenEmployees: boolean;
}) {
  const m = useMessages().pay.acc;
  const [all, setAll] = useState(false);
  const shown = all ? ids : ids.slice(0, COLLAPSED);
  return (
    <div className="mt-1" data-testid="blocker-coaches">
      <ul className="list-none space-y-0.5 pl-0">
        {shown.map((id) => {
          const name = names.get(id);
          return (
            <li key={id} className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">
                {name ?? (loading ? '…' : m.blockers.coachUnknown)}
              </span>
              {canOpenEmployees && name ? (
                <Link
                  className="text-primary underline-offset-2 hover:underline"
                  to={`/employees?search=${encodeURIComponent(name)}`}
                  aria-label={m.blockers.fixCoachFor(name)}
                >
                  {m.blockers.fixCoach}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      {ids.length > COLLAPSED ? (
        <Button
          size="sm"
          variant="link"
          className="h-auto p-0"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? m.blockers.collapse : m.blockers.showAll(ids.length)}
        </Button>
      ) : null}
    </div>
  );
}
