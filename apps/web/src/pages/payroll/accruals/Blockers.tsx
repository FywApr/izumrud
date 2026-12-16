import type { PayrollPeriodView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { PERMISSIONS } from '@izumrud/shared';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useAuth } from '@/shared/auth/auth-context';
import { formatMoney } from '@/shared/lib/format';
import { useMessages } from '@/shared/i18n';
import { settingsHref } from './accruals-utils';

const LIMIT = 20;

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
      {warnings.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5">
          {warnings.map((w, i) => (
            <li key={`${w.code}-${i}`} className="break-words">
              {w.message}
              {w.code === 'CORRECTION_STALE' && w.params?.oldValue && w.params.newValue ? (
                <span className="text-muted-foreground" data-testid="stale-values">
                  {' '}
                  (
                  {m.blockers.staleValues(
                    formatMoney(w.params.oldValue),
                    formatMoney(w.params.newValue),
                  )}
                  )
                </span>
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
