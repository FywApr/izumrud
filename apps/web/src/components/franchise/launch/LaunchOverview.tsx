import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { franchiseLaunchApi, type LaunchOverviewRow } from '@/shared/api/franchise-launch-api';
import { useMessages } from '@/shared/i18n';
import { isForbidden, launchKeys } from './launch-utils';
import { EmptyState } from '@/components/common/EmptyState';
import { Lock, SlidersHorizontal } from 'lucide-react';
import { PERMISSIONS } from '@izumrud/shared';
import { useAuth } from '@/shared/auth/auth-context';
import { LaunchDefaultsDialog } from './LaunchDefaultsDialog';

/** Вкладка «Запуск франчайзи» головного офиса: сводка путей запуска в области пользователя. */
export function LaunchOverview() {
  const msgs = useMessages();
  const all = msgs.frl;
  const { canNetwork } = useAuth();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const canSettings = canNetwork(PERMISSIONS.FRANCHISE_LAUNCH_MANAGE);
  const t = all.overview;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const query = useQuery({
    queryKey: launchKeys.overview(page, pageSize),
    queryFn: () => franchiseLaunchApi.overview({ page, pageSize }),
  });
  const columns = useMemo<DataTableColumn<LaunchOverviewRow>[]>(
    () => [
      {
        id: 'org',
        header: t.organization,
        cell: ({ row }) => (
          <Link
            to={`/franchise/${row.original.organizationId}?tab=launch`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {row.original.organizationName}
          </Link>
        ),
      },
      {
        id: 'state',
        header: t.state,
        cell: ({ row }) =>
          row.original.launched ? (
            <StatusBadge label={t.launched} tone="success" />
          ) : row.original.started ? (
            <StatusBadge label={t.inProgress} tone="info" />
          ) : (
            <StatusBadge label={t.notStarted} tone="neutral" />
          ),
      },
      {
        id: 'progress',
        header: t.progress,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {t.progressText(row.original.completedStages, row.original.totalStages)}
          </span>
        ),
      },
      {
        id: 'open',
        header: t.actions,
        cell: ({ row }) => (
          <Button asChild variant="outline" size="sm">
            <Link
              to={`/franchise/${row.original.organizationId}?tab=launch`}
              aria-label={t.openLabel(row.original.organizationName)}
            >
              {t.open}
            </Link>
          </Button>
        ),
      },
    ],
    [t],
  );
  if (isForbidden(query.error))
    return <EmptyState icon={Lock} title={all.forbiddenTitle} description={all.forbiddenText} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{all.subtitleHq}</p>
        {canSettings ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSettingsOpen(true)}
            data-testid="launch-defaults-open"
          >
            <SlidersHorizontal aria-hidden />
            {msgs.fg.launchSettings.open}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.organizationId}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.caption}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              entityLabel={t.entity}
            />
          ) : null
        }
      />
      {settingsOpen ? <LaunchDefaultsDialog onOpenChange={setSettingsOpen} /> : null}
    </div>
  );
}
