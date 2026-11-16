import { useQuery } from '@tanstack/react-query';
import type { RoleView } from '@izumrud/shared';
import { useMemo } from 'react';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { StatusBadge } from '@/components/common/StatusBadge';
import { accessApi } from '@/shared/api/endpoints';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

export function RolesSettingsPage() {
  const m = useMessages();
  const roles = useQuery<RoleView[], ApiError>({
    queryKey: ['access', 'roles'],
    queryFn: accessApi.roles,
  });

  const columns = useMemo<DataTableColumn<RoleView>[]>(
    () => [
      {
        id: 'name',
        header: m.settings.role,
        cell: ({ row }) => (
          <div className="min-w-40">
            <p className="font-medium">{row.original.name}</p>
            <p className="font-mono text-xs text-muted-foreground">{row.original.code}</p>
          </div>
        ),
      },
      {
        id: 'permissions',
        header: m.settings.permissions,
        cell: ({ row }) =>
          row.original.permissions.length ? (
            <div className="flex flex-wrap gap-1">
              {row.original.permissions.map((code) => (
                <StatusBadge key={code} label={code} tone="info" className="font-mono" />
              ))}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">{m.settings.noPermissions}</span>
          ),
      },
    ],
    [m],
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{m.settings.rolesReadOnly}</p>
      <DataTable
        columns={columns}
        data={roles.data}
        getRowId={(row) => row.id}
        isLoading={roles.isLoading}
        error={roles.error}
        onRetry={() => void roles.refetch()}
        emptyTitle={m.common.noData}
        caption={m.settings.roles}
      />
    </div>
  );
}
