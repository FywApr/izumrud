import { DateField } from '@/components/common/DateField';
import type { FranchiseOverviewView, OverviewSection } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Lock } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { FeatureChips } from '@/components/franchise/FranchiseBits';
import { franchiseKeys } from '@/components/franchise/franchise-queries';
import { useRestriction } from '@/components/franchise/reports/use-restriction';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { franchiseNetworkApi } from '@/shared/api/franchise-network-api';
import { useMessages } from '@/shared/i18n';
import { humanSourceLabel } from '@/shared/lib/source-label';
import { formatDateTime } from '@/shared/lib/format';
import { sectionUnit, sectionValue, warningHref } from './network-utils';

const SECTION_KEYS = [
  'revenue',
  'attendance',
  'sales',
  'quality',
  'training',
  'documents',
  'reporting',
  'obligations',
] as const;

function Section({ id, section }: { id: (typeof SECTION_KEYS)[number]; section: OverviewSection }) {
  const messages = useMessages();
  const t = messages.frn.overview;
  const source = humanSourceLabel(section.source, messages);
  const unit = sectionUnit(section);
  const entries = Object.entries(section.data ?? {}).filter(([k]) => k !== 'unit');
  return (
    <section
      className="surface space-y-2 p-4"
      aria-labelledby={`ov-${id}`}
      data-testid={`overview-${id}`}
      data-status={section.status}
    >
      <h3 id={`ov-${id}`} className="text-base font-semibold">
        {t.sections[id]}
      </h3>
      {section.status === 'NO_ACCESS' ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground" role="status">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <span className="font-medium text-foreground">{t.noAccess}.</span>{' '}
            {section.reason ?? ''}
          </span>
        </p>
      ) : section.status === 'NO_DATA' ? (
        <p className="text-sm text-muted-foreground" role="status">
          <span className="font-medium text-foreground">{t.noData}.</span> {section.reason ?? ''}
        </p>
      ) : (
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {entries.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{t.fields[k] ?? k}</dt>
              <dd className="text-sm font-medium break-words tabular-nums">
                {sectionValue(k, v, unit, t.yes, t.no)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {section.status === 'NO_ACCESS' && entries.length > 0 ? (
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {entries.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{t.fields[k] ?? k}</dt>
              <dd className="text-sm font-medium tabular-nums">
                {sectionValue(k, v, unit, t.yes, t.no)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {id === 'revenue' ? <p className="text-xs text-muted-foreground">{t.revenueNote}</p> : null}
      {source ? <p className="text-[11px] text-muted-foreground">{t.sourceLabel(source)}</p> : null}
    </section>
  );
}

/** «Доступ и видимость данных» (ТЗ 2.5.12): только реальные данные — пакет, режим, недоступные блоки обзора. */
function AccessBlock({
  organizationId,
  overview,
}: {
  organizationId: string;
  overview: FranchiseOverviewView;
}) {
  const t = useMessages().frn.overview;
  const { can } = useAuth();
  const pkg = useQuery({
    queryKey: franchiseKeys.orgPackage(organizationId),
    queryFn: () => franchiseApi.organizationPackage(organizationId),
    retry: false,
  });
  const restriction = useRestriction(organizationId, can(PERMISSIONS.FRANCHISE_REPORTS_READ));
  const hidden = SECTION_KEYS.filter((k) => overview.sections[k].status === 'NO_ACCESS').map(
    (k) => t.sections[k],
  );
  const r = restriction.data;
  const mode = restriction.isError
    ? t.access.modeError
    : !r
      ? null
      : r.restricted
        ? r.activeOverride
          ? t.access.modeOverride
          : t.access.modeOn
        : t.access.modeOff;
  return (
    <section
      className="surface space-y-3 p-4"
      aria-labelledby="ov-access"
      data-testid="overview-access"
    >
      <h3 id="ov-access" className="text-base font-semibold">
        {t.access.title}
      </h3>
      <p className="text-sm text-muted-foreground">{t.access.intro}</p>
      <div className="space-y-1.5">
        <h4 className="text-[11px] text-muted-foreground">{t.access.package}</h4>
        {pkg.isLoading ? (
          <p className="text-sm text-muted-foreground">…</p>
        ) : pkg.isError ? (
          <p className="text-sm text-muted-foreground">{t.access.packageError}</p>
        ) : pkg.data?.current ? (
          <FeatureChips features={pkg.data.current.packageVersion.features} />
        ) : (
          <p className="text-sm text-muted-foreground">{t.access.packageNone}</p>
        )}
      </div>
      {mode ? (
        <div className="space-y-1">
          <h4 className="text-[11px] text-muted-foreground">{t.access.mode}</h4>
          <p className="text-sm font-medium" data-testid="overview-access-mode">
            {mode}
          </p>
          {r && r.restricted && r.blocked.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t.access.blocked(r.blocked.map((b) => t.access.blockedKinds[b]).join(', '))}
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="text-sm" data-testid="overview-access-hidden">
        {hidden.length > 0 ? t.access.hiddenBlocks(hidden.join(', ')) : t.access.allBlocks}
      </p>
    </section>
  );
}

/** «Обзор» карточки франчайзи (ТЗ 2.5.12–2.5.13): блоки из тех же источников; недоступный блок — честно «нет доступа». */
export function OverviewTab({ organizationId }: { organizationId: string }) {
  const t = useMessages().frn.overview;
  const { can } = useAuth();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const invalid = Boolean(from && to && to < from);
  const query = useQuery<FranchiseOverviewView>({
    queryKey: ['franchise-network', 'org-overview', organizationId, from, to],
    queryFn: () =>
      franchiseNetworkApi.organizationOverview(organizationId, {
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      }),
    enabled: !invalid,
  });
  return (
    <div className="space-y-4">
      <div className="surface flex flex-col gap-3 p-3 sm:flex-row sm:items-end sm:justify-between">
        <div
          role="group"
          aria-label={t.periodLabel}
          className="flex min-w-0 flex-wrap items-end gap-3"
        >
          <div className="space-y-1">
            <Label htmlFor="ov-from" className="text-[11px] text-muted-foreground">
              {t.from}
            </Label>
            <DateField clearable id="ov-from" value={from} onChange={setFrom} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ov-to" className="text-[11px] text-muted-foreground">
              {t.to}
            </Label>
            <DateField clearable id="ov-to" value={to} onChange={setTo} />
          </div>
          {invalid ? (
            <p role="alert" className="text-sm text-destructive">
              {t.periodInvalid}
            </p>
          ) : !from && !to ? (
            <p className="self-center text-sm font-medium" data-testid="overview-all-time">
              {t.allTime}
            </p>
          ) : null}
        </div>
        {can(PERMISSIONS.FRANCHISE_REPORTS_SUBMIT) && can(PERMISSIONS.FRANCHISE_REPORTS_READ) ? (
          <div className="border-t pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
            <Button asChild className="w-full sm:w-auto" title={t.sendReportHint}>
              <Link
                to={`/franchise/${organizationId}?tab=reports`}
                data-testid="overview-send-report"
              >
                {t.sendReport}
              </Link>
            </Button>
          </div>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground" data-testid="overview-chart-note">
        {t.chartNote}
      </p>
      {query.isLoading ? (
        <LoadingSkeleton variant="card" />
      ) : query.isError ? (
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      ) : query.data ? (
        <>
          <section className="surface space-y-2 p-4" aria-labelledby="ov-warnings">
            <h3 id="ov-warnings" className="text-base font-semibold">
              {t.warningsTitle}
            </h3>
            {query.data.warnings.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.warningsEmpty}</p>
            ) : (
              <ul className="space-y-2" data-testid="overview-warnings">
                {query.data.warnings.map((w) => {
                  const href = warningHref(organizationId, w.link);
                  return (
                    <li
                      key={`${w.kind}-${w.title}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900"
                    >
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="size-4 shrink-0" aria-hidden />
                        {w.title}
                      </span>
                      {href ? (
                        <Button asChild size="sm" variant="outline">
                          <Link to={href}>{t.warningOpen}</Link>
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <div className="grid gap-4 lg:grid-cols-2">
            {SECTION_KEYS.map((k) => (
              <Section key={k} id={k} section={query.data.sections[k]} />
            ))}
          </div>
          <AccessBlock organizationId={organizationId} overview={query.data} />
          <p className="text-xs text-muted-foreground">{formatDateTime(query.data.generatedAt)}</p>
        </>
      ) : null}
    </div>
  );
}
