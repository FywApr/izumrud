import {
  PAGINATION_DEFAULTS,
  PERMISSIONS,
  type LeaveReasonView,
  type LeaveReport,
  type LeaveReportRow,
  type LifecyclePersonRef,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Flag, LogOut, UserRound, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { ApiError } from '@/shared/api/errors';
import { leaveReasonsApi, type LeaveReportQuery } from '@/shared/api/lifecycle-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { PeriodFields } from '@/pages/analytics/analytics-ui';
import { defaultPeriod } from '@/pages/analytics/analytics-utils';
import { MismatchBadge } from './LeaveReasonsSection';

const ALL = '__all__';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZES = [20, 50, 100];

/** Фильтры отчёта в URL: период, организация, филиал, администратор, причина, расхождения, страница. */
function useLeaveReportFilters() {
  const [params, setParams] = useSearchParams();
  const def = defaultPeriod();
  const raw = (k: string) => params.get(k) ?? '';
  const from = DATE.test(raw('from')) ? raw('from') : def.from;
  const to = DATE.test(raw('to')) ? raw('to') : def.to;
  const page = Math.max(1, Number(raw('page')) || 1);
  const size = Number(raw('size'));
  const pageSize = PAGE_SIZES.includes(size) ? size : PAGINATION_DEFAULTS.pageSize;
  /** Любое изменение фильтра возвращает на первую страницу. */
  const setMany = (values: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  };
  const set = (key: string, value: string) => setMany({ [key]: value });
  return {
    from,
    to,
    organizationId: params.get('organizationId') ?? undefined,
    branchId: params.get('branchId') ?? undefined,
    adminId: params.get('adminId') ?? undefined,
    reasonId: params.get('reasonId') ?? undefined,
    mismatchOnly: params.get('mismatch') === '1',
    page,
    pageSize,
    periodInvalid: to < from,
    set,
    setMany,
  };
}

function ReasonCell({ side }: { side: LeaveReportRow['admin'] | LeaveReportRow['parent'] }) {
  const t = useMessages().lc.report;
  const r = useMessages().lc.reasons;
  if (!side) return <span className="text-muted-foreground">{t.notSpecified}</span>;
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="font-medium break-words">{side.reason?.name ?? r.noReason}</p>
      {side.comment ? (
        <p className="line-clamp-3 text-xs break-words text-muted-foreground" title={side.comment}>
          {side.comment}
        </p>
      ) : null}
      {'channel' in side && side.channel === 'CRM' ? (
        <p className="text-xs text-muted-foreground">{r.viaCrm}</p>
      ) : null}
    </div>
  );
}

function ByReason({ report }: { report: LeaveReport }) {
  const t = useMessages().lc.report;
  const rows = report.summary.byReason;
  return (
    <section className="space-y-2" aria-labelledby="lr-by-reason">
      <h2 id="lr-by-reason" className="text-base font-semibold">
        {t.byReason}
      </h2>
      <div className="surface overflow-x-auto">
        <Table data-testid="leave-by-reason">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t.colReason}</TableHead>
              <TableHead scope="col" className="text-right">
                {t.colAdminCount}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t.colParentCount}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.reason?.id ?? 'none'}>
                <TableCell className={r.reason ? 'font-medium' : 'text-muted-foreground'}>
                  {r.reason?.name ?? t.notSpecified}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.admin}</TableCell>
                <TableCell className="text-right tabular-nums">{r.parent}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** Отчёт «Причины ухода» (ТЗ 2.4.1, 2.5.3): обе причины рядом и признак расхождения. */
export function LeaveReasonsReportPage() {
  const m = useMessages();
  const t = m.lc.report;
  const { can } = useAuth();
  const f = useLeaveReportFilters();
  const scope = useOrgScope(PERMISSIONS.CLIENT_WORK_ANALYTICS_READ);
  const orgId =
    scope.organizations.find((o) => o.id === f.organizationId)?.id ?? scope.organizationId;
  const branches = (scope.branches.data ?? []).filter((b) => !orgId || b.organization.id === orgId);

  const base: LeaveReportQuery = {
    from: f.from,
    to: f.to,
    organizationId: orgId || undefined,
    branchId: f.branchId,
    reasonId: f.reasonId,
    mismatchOnly: f.mismatchOnly,
  };
  const query = useQuery<LeaveReport, ApiError>({
    queryKey: [
      'leave-reasons',
      'report',
      { ...base, adminId: f.adminId, page: f.page, size: f.pageSize },
    ],
    queryFn: () =>
      leaveReasonsApi.report({ ...base, adminId: f.adminId, page: f.page, pageSize: f.pageSize }),
    enabled: !f.periodInvalid && scope.branches.isSuccess,
    placeholderData: keepPreviousData,
  });
  // Список администраторов — из отчёта без фильтров по администратору/причине (максимальная страница).
  const adminsQuery = useQuery<LeaveReport, ApiError>({
    queryKey: [
      'leave-reasons',
      'report',
      'admins',
      { from: f.from, to: f.to, orgId, branchId: f.branchId },
    ],
    queryFn: () =>
      leaveReasonsApi.report({
        from: f.from,
        to: f.to,
        organizationId: orgId || undefined,
        branchId: f.branchId,
        pageSize: PAGINATION_DEFAULTS.maxPageSize,
      }),
    enabled: !f.periodInvalid && scope.branches.isSuccess,
  });
  const dictionary = useQuery<LeaveReasonView[], ApiError>({
    queryKey: ['leave-reasons', orgId, 'active'],
    queryFn: () => leaveReasonsApi.list(orgId),
    enabled: Boolean(orgId),
  });

  const admins = new Map<string, LifecyclePersonRef>();
  for (const r of adminsQuery.data?.items ?? [])
    if (r.responsibleAdmin) admins.set(r.responsibleAdmin.id, r.responsibleAdmin);
  const d = query.data;
  const canOpenChild = can(PERMISSIONS.CHILDREN_READ);

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.subtitle} />
      <section
        className="surface grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4"
        aria-label={t.filters}
      >
        <PeriodFields from={f.from} to={f.to} onChange={f.set} />
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={t.organization}
            className="lg:w-full lg:max-w-none"
            value={orgId}
            onChange={(v) =>
              // Филиал, администратор и причина относятся к организации — сбрасываются.
              f.setMany({ organizationId: v, branchId: '', adminId: '', reasonId: '' })
            }
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <FilterSelect
          label={m.an.branch}
          className="lg:w-full lg:max-w-none"
          value={f.branchId ?? ALL}
          onChange={(v) => f.set('branchId', v === ALL ? '' : v)}
          options={[
            { value: ALL, label: m.an.allBranches },
            ...branches.map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <FilterSelect
          label={m.an.admin}
          className="lg:w-full lg:max-w-none"
          value={f.adminId ?? ALL}
          onChange={(v) => f.set('adminId', v === ALL ? '' : v)}
          options={[
            { value: ALL, label: m.an.allAdmins },
            ...[...admins.values()].map((a) => ({ value: a.id, label: a.fullName })),
          ]}
        />
        <FilterSelect
          label={t.reason}
          className="lg:w-full lg:max-w-none"
          value={f.reasonId ?? ALL}
          onChange={(v) => f.set('reasonId', v === ALL ? '' : v)}
          options={[
            { value: ALL, label: t.allReasons },
            ...(dictionary.data ?? []).map((r) => ({ value: r.id, label: r.name })),
          ]}
        />
        <div className="flex min-h-12 items-center gap-2">
          <Checkbox
            id="lr-mismatch"
            checked={f.mismatchOnly}
            onCheckedChange={(v) => f.set('mismatch', v === true ? '1' : '')}
          />
          <Label htmlFor="lr-mismatch" className="font-normal">
            {t.mismatchOnly}
          </Label>
        </div>
        {f.periodInvalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2 lg:col-span-4">
            {m.an.periodInvalid}
          </p>
        ) : null}
      </section>

      {f.periodInvalid ? null : scope.branches.isError ? (
        <ErrorState onRetry={() => void scope.branches.refetch()} />
      ) : query.isLoading || scope.branches.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.error ? (
        <ErrorState
          variant={query.error.status === 403 ? 'forbidden' : 'error'}
          title={t.loadError}
          description={query.error.message}
          requestId={query.error.requestId}
          onRetry={() => void query.refetch()}
        />
      ) : d ? (
        <>
          <div
            className="grid grid-cols-2 gap-3 lg:grid-cols-5"
            role="group"
            aria-label={t.title}
            data-testid="leave-report-kpis"
          >
            <KpiCard icon={LogOut} title={t.departures} value={d.summary.departures} />
            <KpiCard
              icon={UserRound}
              tone="teal"
              title={t.withAdmin}
              value={d.summary.withAdminReason}
            />
            <KpiCard
              icon={Users}
              tone="sky"
              title={t.withParent}
              value={d.summary.withParentReason}
            />
            <KpiCard icon={Flag} tone="amber" title={t.withBoth} value={d.summary.withBoth} />
            <KpiCard
              icon={AlertTriangle}
              tone="rose"
              title={t.mismatches}
              value={d.summary.mismatches}
            />
          </div>
          {d.meta.total === 0 ? (
            <EmptyState title={t.empty} description={t.emptyHint} />
          ) : (
            <>
              <ByReason report={d} />
              <section className="space-y-2" aria-labelledby="lr-list">
                <h2 id="lr-list" className="text-base font-semibold">
                  {t.list}
                </h2>
                <div className="surface overflow-x-auto">
                  <Table data-testid="leave-report-table" className="min-w-[56rem]">
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">{t.colChild}</TableHead>
                        <TableHead scope="col">{t.colDate}</TableHead>
                        <TableHead scope="col">{t.colResponsible}</TableHead>
                        <TableHead scope="col">{t.colAdmin}</TableHead>
                        <TableHead scope="col">{t.colParent}</TableHead>
                        <TableHead scope="col">{t.colMismatch}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {d.items.map((r) => (
                        <TableRow key={r.expulsionId} className="align-top">
                          <TableCell className="whitespace-normal">
                            {canOpenChild ? (
                              <Link
                                to={`/children/${r.child.id}?tab=lifecycle`}
                                className="font-medium text-primary underline-offset-2 hover:underline"
                              >
                                {r.child.fullName}
                              </Link>
                            ) : (
                              <span className="font-medium">{r.child.fullName}</span>
                            )}
                            <p className="text-xs text-muted-foreground">
                              {r.child.code} · {r.branch.name}
                            </p>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {formatDate(r.expelledOn, { timeZone: 'UTC' })}
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            {r.responsibleAdmin?.fullName ?? (
                              <span className="text-muted-foreground">{t.noResponsible}</span>
                            )}
                          </TableCell>
                          <TableCell className="max-w-64 whitespace-normal">
                            <ReasonCell side={r.admin} />
                          </TableCell>
                          <TableCell className="max-w-64 whitespace-normal">
                            <ReasonCell side={r.parent} />
                          </TableCell>
                          <TableCell>
                            {r.mismatch === null ? (
                              <span className="text-xs text-muted-foreground">
                                {t.incomparable}
                              </span>
                            ) : (
                              <MismatchBadge mismatch={r.mismatch} />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <Pagination
                  page={d.meta.page}
                  pageSize={d.meta.pageSize}
                  total={d.meta.total}
                  pageSizeOptions={PAGE_SIZES}
                  entityLabel={t.entity}
                  onPageChange={(p) => f.set('page', String(p))}
                  onPageSizeChange={(s) => f.set('size', String(s))}
                />
              </section>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
