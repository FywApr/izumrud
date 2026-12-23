import { PERMISSIONS, type FranchisePackageView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ListTree, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { StatusBadge } from '@/components/common/StatusBadge';
import { franchiseKeys, usePackages } from '@/components/franchise/franchise-queries';
import { actionErrorMessage, royaltyBrief } from '@/components/franchise/franchise-utils';
import { PackageCreateDialog, VersionsDialog } from '@/components/franchise/PackageDialogs';
import { Button } from '@/components/ui/button';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

/** Пакеты франшизы: список, версии (неизменяемые), создание пакета и версии, архивация. */
export function PackagesTab() {
  const m = useMessages().fr;
  const t = m.pkg;
  const { can } = useAuth();
  const qc = useQueryClient();
  const canManage = can(PERMISSIONS.FRANCHISE_PACKAGES_MANAGE);
  const [createOpen, setCreateOpen] = useState(false);
  const [versionsId, setVersionsId] = useState<string | null>(null);
  const packages = usePackages();
  const toggle = useMutation({
    mutationFn: (p: FranchisePackageView) =>
      franchiseApi.updatePackage(p.id, { status: p.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: () => {
      toast.success(t.statusChanged);
      void qc.invalidateQueries({ queryKey: franchiseKeys.packages });
    },
    onError: (e) => toast.error(actionErrorMessage(e, m.common.saveFailed)),
  });
  const selected = packages.data?.find((p) => p.id === versionsId) ?? null;

  const columns = useMemo<DataTableColumn<FranchisePackageView>[]>(
    () => [
      {
        id: 'name',
        header: t.columns.name,
        cell: ({ row }) => (
          <div className="min-w-36">
            <span className="font-semibold">{row.original.name}</span>
            <span className="block text-[11px] text-muted-foreground">{row.original.code}</span>
          </div>
        ),
      },
      {
        id: 'version',
        header: t.columns.version,
        cell: ({ row }) =>
          row.original.latestVersion ? t.versionNo(row.original.latestVersion.version) : '—',
      },
      {
        id: 'royalty',
        header: t.columns.royalty,
        cell: ({ row }) =>
          row.original.latestVersion ? (
            <span className="block min-w-40">{royaltyBrief(row.original.latestVersion)}</span>
          ) : (
            '—'
          ),
      },
      {
        id: 'features',
        header: t.columns.features,
        cell: ({ row }) =>
          row.original.latestVersion ? (
            <span className="tabular-nums">{row.original.latestVersion.features.length}</span>
          ) : (
            '—'
          ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.status === 'ACTIVE' ? t.statusActive : t.statusArchived}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.columns.actions}</span>,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVersionsId(row.original.id)}
              aria-label={`${t.versions}: ${row.original.name}`}
            >
              <ListTree aria-hidden />
              {t.versions}
            </Button>
            {canManage ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(row.original)}
                aria-label={`${row.original.status === 'ACTIVE' ? t.archive : t.restore}: ${row.original.name}`}
              >
                {row.original.status === 'ACTIVE' ? t.archive : t.restore}
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [t, canManage, toggle],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t.versionsImmutable}</p>
        {canManage ? (
          <Button type="button" onClick={() => setCreateOpen(true)} data-testid="package-create">
            <Plus aria-hidden />
            {t.create}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={packages.data}
        getRowId={(r) => r.id}
        isLoading={packages.isLoading}
        error={packages.error}
        onRetry={() => void packages.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={t.title}
      />
      {createOpen ? <PackageCreateDialog open={createOpen} onOpenChange={setCreateOpen} /> : null}
      {selected ? (
        <VersionsDialog pkg={selected} onOpenChange={(o) => !o && setVersionsId(null)} />
      ) : null}
    </div>
  );
}
