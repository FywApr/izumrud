import { DateField } from '@/components/common/DateField';
import {
  CRM_CONNECTION_STATUS_LABELS,
  CRM_EVENT_KIND_LABELS,
  CRM_EVENT_KINDS,
  CRM_EVENT_STATUS_LABELS,
  CRM_EVENT_STATUSES,
  PAGINATION_DEFAULTS,
  PERMISSIONS,
  type CrmEventStatus,
  type CrmEventView,
  type CrmLogEntryView,
  type Paginated,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterBox, FilterSelect, type FilterOption } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { crmErrorMessage, EVENT_TONE } from '@/components/crm/crm-ui';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ApiError } from '@/shared/api/errors';
import {
  crmQueryKeys,
  integrationsApi,
  type CrmEventsQuery,
  type CrmLogQuery,
} from '@/shared/api/integrations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { DATE_PATTERN, endOfDayIso, isRetryable, startOfDayIso } from './crm-logic';

const ALL = '__all__';
type View = 'log' | 'events';

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const LOG_STATUS_TONE: Record<string, StatusTone> = {
  OK: 'success',
  SENT: 'success',
  RECEIVED: 'info',
  IGNORED: 'neutral',
  PENDING: 'info',
  PROCESSING: 'info',
  CONFIGURED: 'info',
  CONNECTED: 'success',
  FAILED_RETRY: 'warning',
  NOT_CONNECTED: 'warning',
  DISABLED: 'neutral',
  CANCELLED: 'neutral',
  FAILED: 'danger',
  ERROR: 'danger',
};

/** Журнал интеграции и очередь событий CRM (ТЗ 2.4.5): фильтры в URL, ручной повтор. */
export function CrmJournalPage() {
  const messages = useMessages();
  const m = messages.crm.journal;
  const { can } = useAuth();
  const canRetry = can(PERMISSIONS.INTEGRATIONS_CRM_RETRY);
  const queryClient = useQueryClient();
  const scope = useOrgScope(PERMISSIONS.INTEGRATIONS_CRM_LOG_READ);
  const [params, setParams] = useSearchParams();

  const view: View = params.get('view') === 'events' ? 'events' : 'log';
  const page = positiveInt(params.get('page'), 1);
  const pageSize = Math.min(
    positiveInt(params.get('pageSize'), PAGINATION_DEFAULTS.pageSize),
    PAGINATION_DEFAULTS.maxPageSize,
  );
  const organizationId = params.get('organizationId') ?? '';
  const branchId = params.get('branchId') ?? '';
  const action = params.get('action') ?? '';
  const status = params.get('status') ?? '';
  const kind = params.get('kind') ?? '';
  const externalId = params.get('externalId') ?? '';
  const fromRaw = params.get('from') ?? '';
  const toRaw = params.get('to') ?? '';
  const from = DATE_PATTERN.test(fromRaw) ? fromRaw : '';
  const to = DATE_PATTERN.test(toRaw) ? toRaw : '';
  const periodInvalid = Boolean(from && to && from > to);

  const update = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '' || value === ALL) next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      });
    },
    [setParams],
  );

  const period = {
    from: from && !periodInvalid ? startOfDayIso(from) : undefined,
    to: to && !periodInvalid ? endOfDayIso(to) : undefined,
  };
  const logQuery: CrmLogQuery = {
    organizationId: organizationId || undefined,
    branchId: branchId || undefined,
    action: action || undefined,
    status: status || undefined,
    kind: kind || undefined,
    externalId: externalId.trim() || undefined,
    ...period,
    page,
    pageSize,
  };
  const eventsQuery: CrmEventsQuery = {
    organizationId: organizationId || undefined,
    branchId: branchId || undefined,
    status: (CRM_EVENT_STATUSES as readonly string[]).includes(status)
      ? (status as CrmEventStatus)
      : undefined,
    kind: kind || undefined,
    ...period,
    page,
    pageSize,
  };

  const log = useQuery<Paginated<CrmLogEntryView>, ApiError>({
    queryKey: crmQueryKeys.log(logQuery),
    queryFn: () => integrationsApi.log(logQuery),
    placeholderData: keepPreviousData,
    enabled: view === 'log',
  });
  const events = useQuery<Paginated<CrmEventView>, ApiError>({
    queryKey: crmQueryKeys.events(eventsQuery),
    queryFn: () => integrationsApi.events(eventsQuery),
    placeholderData: keepPreviousData,
    enabled: view === 'events',
  });

  const retry = useMutation<CrmEventView, ApiError, string>({
    mutationFn: (id) => integrationsApi.retry(id),
    onSuccess: (event) => {
      toast.success(`${m.retryDone}: ${event.statusLabel}`);
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.all });
    },
    onError: (error) => {
      toast.error(crmErrorMessage(error, messages));
      void queryClient.invalidateQueries({ queryKey: ['crm', 'events'] });
    },
  });

  // Названия организаций/филиалов — из области доступа пользователя.
  const branchById = useMemo(
    () => new Map((scope.branches.data ?? []).map((b) => [b.id, b])),
    [scope.branches.data],
  );
  const orgName = useCallback(
    (id: string) => scope.organizations.find((o) => o.id === id)?.name ?? id,
    [scope.organizations],
  );
  const branchName = useCallback(
    (id: string | null) => (id ? (branchById.get(id)?.name ?? id) : '—'),
    [branchById],
  );

  const orgOptions: FilterOption[] = [
    { value: ALL, label: m.filters.all },
    ...scope.organizations.map((o) => ({ value: o.id, label: o.name })),
  ];
  const branchOptions: FilterOption[] = [
    { value: ALL, label: m.filters.all },
    ...(scope.branches.data ?? [])
      .filter((b) => !organizationId || b.organization.id === organizationId)
      .map((b) => ({ value: b.id, label: b.name })),
  ];
  const actionOptions: FilterOption[] = [
    { value: ALL, label: m.filters.all },
    ...Object.entries(m.actions).map(([value, label]) => ({ value, label })),
  ];
  const statusOptions: FilterOption[] = [
    { value: ALL, label: m.filters.all },
    ...CRM_EVENT_STATUSES.map((s) => ({ value: s, label: CRM_EVENT_STATUS_LABELS[s] })),
    ...(view === 'log'
      ? [
          ...Object.entries(m.logStatuses).map(([value, label]) => ({ value, label })),
          { value: 'CONFIGURED', label: CRM_CONNECTION_STATUS_LABELS.CONFIGURED },
          { value: 'CONNECTED', label: CRM_CONNECTION_STATUS_LABELS.CONNECTED },
          { value: 'ERROR', label: CRM_CONNECTION_STATUS_LABELS.ERROR },
          { value: 'DISABLED', label: CRM_CONNECTION_STATUS_LABELS.DISABLED },
        ]
      : []),
  ];
  const kindOptions: FilterOption[] = [
    { value: ALL, label: m.filters.all },
    ...CRM_EVENT_KINDS.map((k) => ({ value: k, label: CRM_EVENT_KIND_LABELS[k] })),
  ];

  const statusLabel = (s: string) =>
    m.logStatuses[s] ??
    CRM_EVENT_STATUS_LABELS[s as CrmEventStatus] ??
    CRM_CONNECTION_STATUS_LABELS[s as keyof typeof CRM_CONNECTION_STATUS_LABELS] ??
    s;
  const kindLabel = (k: string | null) =>
    k ? (CRM_EVENT_KIND_LABELS[k as keyof typeof CRM_EVENT_KIND_LABELS] ?? k) : null;

  const c = m.columns;
  const logColumns = useMemo<DataTableColumn<CrmLogEntryView>[]>(
    () => [
      {
        id: 'date',
        header: c.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatDateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'action',
        header: c.action,
        cell: ({ row }) => (
          <div className="min-w-36">
            <p className="text-sm">{m.actions[row.original.action] ?? row.original.action}</p>
            {row.original.kind ? (
              <p className="text-xs text-muted-foreground">{kindLabel(row.original.kind)}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: 'entity',
        header: c.entity,
        cell: ({ row }) => (
          <div className="min-w-32 text-xs">
            <p className="text-sm">{orgName(row.original.organizationId)}</p>
            <p className="text-muted-foreground">{branchName(row.original.branchId)}</p>
          </div>
        ),
      },
      {
        id: 'externalId',
        header: c.externalId,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.externalId ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: c.status,
        cell: ({ row }) => (
          <StatusBadge
            label={statusLabel(row.original.status)}
            tone={LOG_STATUS_TONE[row.original.status] ?? 'neutral'}
          />
        ),
      },
      {
        id: 'error',
        header: c.error,
        cell: ({ row }) => (
          <span className="block max-w-72 text-xs break-words text-destructive">
            {row.original.error ?? ''}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- метки зависят от m и областей
    [m, orgName, branchName],
  );

  const eventColumns = useMemo<DataTableColumn<CrmEventView>[]>(
    () => [
      {
        id: 'date',
        header: c.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatDateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'action',
        header: c.action,
        cell: ({ row }) => <span className="text-sm">{row.original.kindLabel}</span>,
      },
      {
        id: 'entity',
        header: c.entity,
        cell: ({ row }) => (
          <div className="min-w-32 text-xs">
            <p className="text-sm">{orgName(row.original.organizationId)}</p>
            <p className="text-muted-foreground">{branchName(row.original.branchId)}</p>
          </div>
        ),
      },
      {
        id: 'externalId',
        header: c.externalId,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.externalId ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: c.status,
        cell: ({ row }) => (
          <StatusBadge label={row.original.statusLabel} tone={EVENT_TONE[row.original.status]} />
        ),
      },
      {
        id: 'error',
        header: c.error,
        cell: ({ row }) => (
          <span className="block max-w-72 text-xs break-words text-destructive">
            {row.original.lastError !== row.original.statusLabel ? row.original.lastError : ''}
          </span>
        ),
      },
      {
        id: 'attempts',
        header: c.attempts,
        cell: ({ row }) => <span className="tabular-nums">{row.original.attempts}</span>,
      },
      {
        id: 'nextAttempt',
        header: c.nextAttempt,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatDateTime(row.original.nextAttemptAt)}
          </span>
        ),
      },
      ...(canRetry
        ? [
            {
              id: 'actions',
              header: c.actions,
              cell: ({ row }: { row: { original: CrmEventView } }) => {
                const e = row.original;
                const allowed = isRetryable(e.status);
                const hint = e.status === 'SENT' ? m.retrySentHint : m.retryNotAllowed;
                return (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!allowed || (retry.isPending && retry.variables === e.id)}
                    title={allowed ? undefined : hint}
                    aria-label={`${m.retry}: ${e.kindLabel}`}
                    onClick={() => retry.mutate(e.id)}
                  >
                    <RotateCw aria-hidden />
                    {m.retry}
                  </Button>
                );
              },
            } satisfies DataTableColumn<CrmEventView>,
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- retry.mutate стабилен
    [m, orgName, branchName, canRetry, retry.isPending, retry.variables],
  );

  const hasFilters = Boolean(
    organizationId || branchId || action || status || kind || externalId || from || to,
  );
  const active = view === 'log' ? log : events;

  return (
    <div className="space-y-4">
      <PageHeader title={m.title} description={m.subtitle} />
      <Tabs
        value={view}
        onValueChange={(v) =>
          update({
            view: v === 'events' ? 'events' : undefined,
            page: undefined,
            status: undefined,
            action: undefined,
            externalId: undefined,
          })
        }
      >
        <TabsList>
          <TabsTrigger value="log">{m.tabs.log}</TabsTrigger>
          <TabsTrigger value="events">{m.tabs.events}</TabsTrigger>
        </TabsList>
      </Tabs>

      <FilterBar
        hasActiveFilters={hasFilters}
        onReset={() =>
          update({
            organizationId: undefined,
            branchId: undefined,
            action: undefined,
            status: undefined,
            kind: undefined,
            externalId: undefined,
            from: undefined,
            to: undefined,
            page: undefined,
          })
        }
      >
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={m.filters.organization}
            value={organizationId || ALL}
            options={orgOptions}
            onChange={(v) => update({ organizationId: v, branchId: undefined, page: undefined })}
          />
        ) : null}
        <FilterSelect
          label={m.filters.branch}
          value={branchId || ALL}
          options={branchOptions}
          onChange={(v) => update({ branchId: v, page: undefined })}
        />
        {view === 'log' ? (
          <FilterSelect
            label={m.filters.action}
            value={action || ALL}
            options={actionOptions}
            onChange={(v) => update({ action: v, page: undefined })}
          />
        ) : null}
        <FilterSelect
          label={m.filters.status}
          value={status || ALL}
          options={statusOptions}
          onChange={(v) => update({ status: v, page: undefined })}
        />
        <FilterSelect
          label={m.filters.kind}
          value={kind || ALL}
          options={kindOptions}
          onChange={(v) => update({ kind: v, page: undefined })}
        />
        {view === 'log' ? (
          <SearchInput
            value={externalId}
            onChange={(v) => update({ externalId: v, page: undefined })}
            label={m.filters.externalId}
            placeholder={m.filters.externalIdPlaceholder}
          />
        ) : null}
        <FilterBox label={m.filters.from}>
          <DateField
            clearable
            aria-label={m.filters.from}
            value={from}
            max={to || undefined}
            onChange={(v) => update({ from: v, page: undefined })}
            className="w-full border-0 bg-transparent px-0 text-sm font-medium shadow-none focus-visible:ring-0"
          />
        </FilterBox>
        <FilterBox label={m.filters.to}>
          <DateField
            clearable
            aria-label={m.filters.to}
            value={to}
            min={from || undefined}
            onChange={(v) => update({ to: v, page: undefined })}
            className="w-full border-0 bg-transparent px-0 text-sm font-medium shadow-none focus-visible:ring-0"
          />
        </FilterBox>
      </FilterBar>
      {periodInvalid ? (
        <p role="alert" className="text-sm text-destructive">
          {m.filters.periodInvalid}
        </p>
      ) : null}

      {view === 'log' ? (
        <DataTable
          columns={logColumns}
          data={log.data?.items}
          getRowId={(row) => row.id}
          isLoading={log.isLoading}
          error={log.error ? { ...log.error, message: crmErrorMessage(log.error, messages) } : null}
          onRetry={() => void log.refetch()}
          emptyTitle={m.emptyLog}
          emptyDescription={m.emptyHint}
          caption={m.tabs.log}
        />
      ) : (
        <DataTable
          columns={eventColumns}
          data={events.data?.items}
          getRowId={(row) => row.id}
          isLoading={events.isLoading}
          error={
            events.error
              ? { ...events.error, message: crmErrorMessage(events.error, messages) }
              : null
          }
          onRetry={() => void events.refetch()}
          emptyTitle={m.emptyEvents}
          emptyDescription={m.emptyHint}
          caption={m.tabs.events}
        />
      )}

      {active.data && active.data.meta.total > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={active.data.meta.total}
          onPageChange={(next) => update({ page: next })}
          onPageSizeChange={(size) => update({ pageSize: size, page: undefined })}
        />
      ) : null}
    </div>
  );
}
