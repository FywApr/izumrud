import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PAGINATION_DEFAULTS, type AuditLogView, type Paginated } from '@izumrud/shared';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { auditApi } from '@/shared/api/endpoints';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Журнал аудита: сервер возвращает только записи в области доступа пользователя. */
export function AuditLogPage() {
  const m = useMessages();
  const [params, setParams] = useSearchParams();
  const page = positiveInt(params.get('page'), 1);
  const pageSize = Math.min(
    positiveInt(params.get('pageSize'), PAGINATION_DEFAULTS.pageSize),
    PAGINATION_DEFAULTS.maxPageSize,
  );
  const action = params.get('action') ?? '';
  const entityType = params.get('entityType') ?? '';

  const update = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '') next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      });
    },
    [setParams],
  );

  const query = useQuery<Paginated<AuditLogView>, ApiError>({
    queryKey: ['audit-logs', { page, pageSize, action, entityType }],
    queryFn: () =>
      auditApi.list({
        page,
        pageSize,
        action: action || undefined,
        entityType: entityType || undefined,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<AuditLogView>[]>(
    () => [
      {
        id: 'createdAt',
        header: m.audit.time,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatDateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'action',
        header: m.audit.action,
        cell: ({ row }) => <code className="font-mono text-xs">{row.original.action}</code>,
      },
      {
        id: 'entity',
        header: m.audit.entity,
        cell: ({ row }) => (
          <div className="min-w-32">
            <p className="text-sm">{row.original.entityType}</p>
            {row.original.entityId ? (
              <p
                className="max-w-48 truncate font-mono text-xs text-muted-foreground"
                title={row.original.entityId}
              >
                {row.original.entityId}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: 'actor',
        header: m.audit.actor,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.actor?.fullName ?? m.audit.system}
          </span>
        ),
      },
    ],
    [m],
  );

  const hasFilters = Boolean(action || entityType);

  return (
    <div className="space-y-4">
      <FilterBar
        hasActiveFilters={hasFilters}
        onReset={() => update({ action: undefined, entityType: undefined, page: undefined })}
      >
        <SearchInput
          value={action}
          onChange={(value) => update({ action: value, page: undefined })}
          label={m.audit.actionFilter}
          placeholder={m.audit.actionFilterPlaceholder}
        />
        <SearchInput
          value={entityType}
          onChange={(value) => update({ entityType: value, page: undefined })}
          label={m.audit.entityFilter}
          placeholder={m.audit.entityFilterPlaceholder}
        />
      </FilterBar>

      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(row) => row.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={m.audit.empty}
        emptyDescription={m.audit.emptyText}
        caption={m.settings.audit}
      />

      {query.data && query.data.meta.total > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={query.data.meta.total}
          onPageChange={(next) => update({ page: next })}
          onPageSizeChange={(size) => update({ pageSize: size, page: undefined })}
        />
      ) : null}
    </div>
  );
}
