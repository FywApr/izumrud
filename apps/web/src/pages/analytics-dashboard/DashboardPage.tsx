import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Camera, History, Info } from 'lucide-react';
import { PERMISSIONS } from '@izumrud/shared';
import { Link } from 'react-router';
import { useState } from 'react';
import { BranchesTable } from '@/components/analytics-dashboard/BranchesTable';
import { DashboardFilters } from '@/components/analytics-dashboard/DashboardFilters';
import { DrillHost } from '@/components/analytics-dashboard/DrillHost';
import { FinanceBlock } from '@/components/analytics-dashboard/FinanceBlock';
import { GroupsTable } from '@/components/analytics-dashboard/GroupsTable';
import { KpiCardView, type DrillRequest } from '@/components/analytics-dashboard/KpiCardView';
import { QueryBoundary } from '@/components/analytics-dashboard/QueryBoundary';
import { FixSnapshotDialog, SnapshotsSheet } from '@/components/analytics-dashboard/Snapshots';
import { useDashboardScope } from '@/components/analytics-dashboard/use-dashboard-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const GROUP_PAGE_SIZE = 50;

function Notes({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
      {items.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

const isPendingCell = (v: unknown): boolean =>
  typeof v === 'object' &&
  v !== null &&
  'status' in v &&
  (v as { status: unknown }).status === 'METHODOLOGY_PENDING';

/** Единая плашка вместо повторов: есть ли на странице показатели с неутверждённой методикой. */
function hasPendingMethodology(
  cards: readonly { status: string }[] | undefined,
  finance: unknown,
  rows: readonly object[] | undefined,
): boolean {
  if (cards?.some(isPendingCell)) return true;
  if (finance && typeof finance === 'object' && Object.values(finance).some(isPendingCell))
    return true;
  return Boolean(rows?.some((r) => Object.values(r).some(isPendingCell)));
}

function PendingBanner() {
  const t = useMessages().ad.dashboard;
  return (
    <section
      role="status"
      aria-label={t.pendingBannerTitle}
      className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="space-y-0.5">
        <p className="font-semibold">{t.pendingBannerTitle}</p>
        <p>{t.pendingBanner}</p>
      </div>
    </section>
  );
}

/** Управленческий дашборд (ТЗ 2.5.2–2.5.4): карточки KPI, финансы и ФОТ, таблицы филиалов и групп. */
export function DashboardPage() {
  const m = useMessages();
  const t = m.ad.dashboard;
  const { can } = useAuth();
  const state = useDashboardScope();
  const [fixOpen, setFixOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<{ open: boolean; id: string | null }>({
    open: false,
    id: null,
  });
  const { scope, filters, branchId, ready, branchNames } = state;
  const [drill, setDrill] = useState<DrillRequest | null>(null);
  const params = {
    from: filters.from,
    to: filters.to,
    organizationId: scope.organizationParam,
    branchId,
  };
  // Страница групп сбрасывается при смене области/периода.
  const sig = JSON.stringify(params);
  const [pageState, setPageState] = useState({ sig, page: 1 });
  const groupPage = pageState.sig === sig ? pageState.page : 1;
  const setGroupPage = (page: number) => setPageState({ sig, page });
  const cards = useQuery({
    queryKey: ['analytics-dashboard', 'cards', params],
    queryFn: () => analyticsDashboardApi.dashboard(params),
    enabled: ready,
  });
  const finance = useQuery({
    queryKey: ['analytics-dashboard', 'finance', params],
    queryFn: () => analyticsDashboardApi.finance(params),
    enabled: ready,
  });
  const branches = useQuery({
    queryKey: ['analytics-dashboard', 'branches', params],
    queryFn: () => analyticsDashboardApi.branches(params),
    enabled: ready,
  });
  const groups = useQuery({
    queryKey: ['analytics-dashboard', 'groups', params, groupPage],
    queryFn: () =>
      analyticsDashboardApi.groups({ ...params, page: groupPage, pageSize: GROUP_PAGE_SIZE }),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const linkQuery = `?from=${filters.from}&to=${filters.to}`;

  let body;
  if (scope.isLoading) body = <LoadingSkeleton variant="card" />;
  else if (scope.error)
    body = <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />;
  else if (scope.organizationId === '') body = <EmptyState title={t.noOrganization} />;
  else if (!ready) body = null;
  else
    body = (
      <div className="space-y-8">
        {hasPendingMethodology(cards.data?.cards, finance.data, [
          ...(branches.data?.rows ?? []),
          ...(groups.data?.rows ?? []),
        ]) ? (
          <PendingBanner />
        ) : null}
        <section className="space-y-3" aria-label={t.cardsTitle}>
          <h2 className="text-lg font-semibold">{t.cardsTitle}</h2>
          <QueryBoundary query={cards} skeleton="card">
            {(d) => (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
                  {d.cards.map((c) => (
                    <KpiCardView key={c.code} card={c} onDrill={setDrill} />
                  ))}
                </div>
                <Notes items={d.notes} />
              </>
            )}
          </QueryBoundary>
        </section>

        <section className="space-y-3" aria-label={m.ad.finance.title}>
          <h2 className="text-lg font-semibold">{m.ad.finance.title}</h2>
          <QueryBoundary query={finance} skeleton="card">
            {(d) => <FinanceBlock data={d} onDrill={setDrill} />}
          </QueryBoundary>
        </section>

        <section className="space-y-3" aria-label={t.branchesTitle}>
          <h2 className="text-lg font-semibold">{t.branchesTitle}</h2>
          <QueryBoundary query={branches}>
            {(d) => (
              <>
                <BranchesTable rows={d.rows} query={linkQuery} />
                <Notes items={d.notes} />
              </>
            )}
          </QueryBoundary>
        </section>

        <section className="space-y-3" aria-label={t.groupsTitle}>
          <h2 className="text-lg font-semibold">{t.groupsTitle}</h2>
          <QueryBoundary query={groups}>
            {(d) => (
              <>
                <GroupsTable rows={d.rows} />
                <Pagination
                  page={d.page}
                  pageSize={d.pageSize}
                  total={d.total}
                  onPageChange={setGroupPage}
                  pageSizeOptions={[GROUP_PAGE_SIZE]}
                />
              </>
            )}
          </QueryBoundary>
        </section>
      </div>
    );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          <>
            <nav aria-label={t.navLabel} className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline">
                <Link to={`/analytics/capacity${linkQuery}`}>{t.openCapacity}</Link>
              </Button>
              {can(PERMISSIONS.ANALYTICS_SNAPSHOTS_READ) ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!ready}
                  onClick={() => setSnapshots({ open: true, id: null })}
                  data-testid="snapshot-list"
                >
                  <History aria-hidden />
                  {m.ad.snapshots.listButton}
                </Button>
              ) : null}
            </nav>
            {can(PERMISSIONS.ANALYTICS_SNAPSHOTS_MANAGE) ? (
              <>
                <Separator orientation="vertical" className="mx-1 hidden h-6 xl:block" />
                <div role="group" aria-label={t.dataActionsLabel}>
                  <Button
                    type="button"
                    disabled={!ready}
                    onClick={() => setFixOpen(true)}
                    data-testid="snapshot-fix"
                  >
                    <Camera aria-hidden />
                    {m.ad.snapshots.fixButton}
                  </Button>
                </div>
              </>
            ) : null}
          </>
        }
      />
      <DashboardFilters state={state} />
      {body}
      {fixOpen ? (
        <FixSnapshotDialog
          organizationId={scope.organizationParam}
          organizationName={scope.organizations.find((o) => o.id === scope.organizationId)?.name}
          onOpenChange={setFixOpen}
          onFixed={(snap) =>
            can(PERMISSIONS.ANALYTICS_SNAPSHOTS_READ)
              ? setSnapshots({ open: true, id: snap.id })
              : undefined
          }
        />
      ) : null}
      {snapshots.open ? (
        <SnapshotsSheet
          key={snapshots.id ?? 'list'}
          open
          onOpenChange={(o) => !o && setSnapshots({ open: false, id: null })}
          organizationId={scope.organizationParam}
          initialId={snapshots.id}
        />
      ) : null}
      <DrillHost request={drill} onClose={() => setDrill(null)} branchNames={branchNames} />
    </div>
  );
}
