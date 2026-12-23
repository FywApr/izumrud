import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { checklistKeys } from './checklist-utils';
import { RatingNote } from './RunParts';

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'danger' }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={`text-lg font-semibold tabular-nums ${tone === 'danger' && value > 0 ? 'text-red-700' : ''}`}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * Сводка аудитов: только факты (счётчики, даты). Открытые критические нарушения выделены; рейтинг не показывается —
 * методика не утверждена (Q-FR-11).
 */
export function AuditSummaryPanel({
  organizationId,
  findingsHref,
}: {
  organizationId?: string;
  /** Ссылка на реестр открытых критических нарушений (страница раздела). */
  findingsHref?: string;
}) {
  const all = useMessages();
  const m = all.cl;
  const fg = all.fg.rating;
  const fgm = all.fg;
  const t = m.summary;
  const { canNetwork } = useAuth();
  const query = useQuery({
    queryKey: [...checklistKeys.auditSummary, organizationId ?? null],
    queryFn: () => checklistsApi.auditSummary(organizationId ? { organizationId } : {}),
  });
  if (query.isLoading) return <LoadingSkeleton variant="table" />;
  if (query.error || !query.data)
    return (
      <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
    );
  const s = query.data;
  const tot = s.totals;
  const branchRows = s.byBranch.filter((b) => b.lastAudit);
  const showOrgs =
    !organizationId && canNetwork(PERMISSIONS.AUDITS_READ) && s.byOrganization.length > 0;
  return (
    <section className="space-y-3" aria-label={t.title} data-testid="audit-summary">
      {tot.openCriticalFindings > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-900"
          data-testid="critical-banner"
        >
          <span>
            {t.openCritical}: {tot.openCriticalFindings}
          </span>
          {findingsHref ? (
            <Link to={findingsHref} className="underline underline-offset-2">
              {t.showCritical}
            </Link>
          ) : null}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        <Stat label={t.auditsCompleted} value={tot.auditsCompleted} />
        <Stat label={t.auditsInProgress} value={tot.auditsInProgress} />
        <Stat label={t.findingsTotal} value={tot.findingsTotal} />
        <Stat label={t.openFindings} value={tot.openFindings} />
        <Stat label={m.facts.severity.MINOR} value={tot.findingsBySeverity.MINOR} />
        <Stat label={m.facts.severity.MAJOR} value={tot.findingsBySeverity.MAJOR} />
        <Stat label={m.facts.severity.CRITICAL} value={tot.findingsBySeverity.CRITICAL} />
      </dl>
      <RatingNote rating={s.rating} />
      {s.methodology?.status === 'PENDING' ? (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
          data-testid="methodology-pending-note"
        >
          {fgm.methodology.pending}
        </p>
      ) : null}
      {branchRows.length > 0 ? (
        <div className="surface overflow-x-auto">
          <table className="w-full text-[13px]" data-testid="branch-last-audit">
            <caption className="sr-only">{fg.lastAudit}</caption>
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columns.branch}
                </th>
                <th scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
                  {t.columns.last}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {fg.passed}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {fg.failed}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {fg.findings}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {fg.label}
                </th>
              </tr>
            </thead>
            <tbody>
              {branchRows.map((b) => (
                <tr key={b.branchId} className="border-t border-border/60">
                  <th scope="row" className="px-4 py-2 text-left font-medium">
                    {b.branchName}
                  </th>
                  <td className="px-2 py-2 whitespace-nowrap">{formatDate(b.lastAuditOn)}</td>
                  <td className="px-2 py-2 tabular-nums">
                    {b.lastAudit?.itemsPassed}/{b.lastAudit?.itemsTotal}
                  </td>
                  <td className="px-2 py-2 tabular-nums">{b.lastAudit?.itemsFailed}</td>
                  <td className="px-2 py-2 tabular-nums">{b.lastAudit?.findingsTotal}</td>
                  <td className="px-2 py-2">
                    {b.lastAudit ? <RatingNote rating={b.lastAudit.rating} compact /> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {showOrgs ? (
        <div className="surface overflow-x-auto">
          <table className="w-full text-[13px]">
            <caption className="sr-only">{t.byOrganization}</caption>
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columns.organization}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {t.columns.audits}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {t.columns.open}
                </th>
                <th scope="col" className="px-2 py-2 font-medium">
                  {t.columns.critical}
                </th>
                <th scope="col" className="px-2 py-2 font-medium whitespace-nowrap">
                  {t.columns.last}
                </th>
              </tr>
            </thead>
            <tbody>
              {s.byOrganization.map((o) => (
                <tr key={o.organizationId} className="border-t border-border/60">
                  <th scope="row" className="px-4 py-2 text-left font-medium">
                    <Link
                      to={`/franchise/${o.organizationId}?tab=audits`}
                      className="hover:underline"
                    >
                      {o.organizationName}
                    </Link>
                  </th>
                  <td className="px-2 py-2 tabular-nums">{o.auditsCompleted}</td>
                  <td className="px-2 py-2 tabular-nums">{o.openFindings}</td>
                  <td className="px-2 py-2">
                    {o.openCriticalFindings > 0 ? (
                      <StatusBadge label={String(o.openCriticalFindings)} tone="danger" />
                    ) : (
                      <span className="tabular-nums">0</span>
                    )}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">{formatDate(o.lastAuditOn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
