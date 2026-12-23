import { CHECKLIST_RUN_STATUSES, PERMISSIONS, type ChecklistRunStatus } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { checklistsApi, type RunKind, type RunListItem } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { checklistKeys, RUN_STATUS_TONE } from './checklist-utils';
import { ALL_VALUE, type ListFilters } from './list-filters';
import { StartRunDialog } from './StartRunDialog';

/**
 * Прохождения чек-листов («Мои / Все», статус) и аудиты. «Мои» — прохождения текущего исполнителя; «Все» —
 * всё, что пользователь вправе читать в своей области (сервер ограничивает выдачу).
 */
export function RunsPanel({
  kind,
  filters,
  organizationId,
}: {
  kind: RunKind;
  filters: ListFilters;
  /** Карточка франчайзи: список только по этой организации. */
  organizationId?: string;
}) {
  const m = useMessages().cl;
  const t = m.runs;
  const audit = kind === 'AUDIT';
  const { can, user } = useAuth();
  const [starting, setStarting] = useState(false);
  const canRead = can(audit ? PERMISSIONS.AUDITS_READ : PERMISSIONS.CHECKLISTS_READ);
  const canAct = can(audit ? PERMISSIONS.AUDITS_CONDUCT : PERMISSIONS.CHECKLISTS_EXECUTE);
  const scope = canRead ? (filters.get('scope') === 'mine' ? 'mine' : 'all') : 'mine';
  // Без права чтения выдача — только свои прохождения; сегмент «Все» скрыт.
  const status = filters.get('status');
  const critical = filters.get('critical') === '1';
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [
      ...checklistKeys.runs,
      kind,
      { scope, status, critical, page, pageSize, organizationId: organizationId ?? null },
    ],
    queryFn: () =>
      checklistsApi.listRuns(kind, {
        ...(scope === 'mine' && user ? { executorId: user.id } : {}),
        ...(status ? { status: status as ChecklistRunStatus } : {}),
        ...(critical ? { hasOpenCritical: true } : {}),
        ...(organizationId ? { organizationId } : {}),
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<RunListItem>[]>(
    () => [
      {
        id: 'title',
        header: t.columns.title,
        cell: ({ row }) => (
          <Link
            to={`/checklists/${audit ? 'audits' : 'runs'}/${row.original.id}`}
            className="font-semibold break-words hover:text-primary hover:underline"
          >
            {row.original.title}
          </Link>
        ),
      },
      { id: 'branch', header: t.columns.branch, cell: ({ row }) => row.original.branch.name },
      {
        id: 'executor',
        header: audit ? t.columns.auditor : t.columns.executor,
        cell: ({ row }) => row.original.executor.fullName,
      },
      {
        id: 'date',
        header: t.columns.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDate(row.original.performedOn)}</span>
        ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={m.run.status[row.original.status]}
            tone={RUN_STATUS_TONE[row.original.status]}
          />
        ),
      },
      ...(audit
        ? [
            {
              id: 'findings',
              header: t.columns.findings,
              cell: ({ row }: { row: { original: RunListItem } }) => (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="tabular-nums">{row.original.findingsTotal}</span>
                  {row.original.openCriticalFindings > 0 ? (
                    <StatusBadge
                      label={`${m.run.openCriticalShort}: ${row.original.openCriticalFindings}`}
                      tone="danger"
                    />
                  ) : null}
                </span>
              ),
            } satisfies DataTableColumn<RunListItem>,
          ]
        : []),
    ],
    [m, t, audit],
  );

  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {canRead ? (
            <div
              role="group"
              aria-label={t.scopeLabel}
              className="inline-flex rounded-lg border p-0.5"
            >
              {(['mine', 'all'] as const).map((s) => (
                <Button
                  key={s}
                  type="button"
                  size="sm"
                  variant={scope === s ? 'default' : 'ghost'}
                  className="h-9 flex-1 px-4 sm:flex-none"
                  aria-pressed={scope === s}
                  onClick={() => filters.set({ scope: s })}
                  data-testid={`scope-${s}`}
                >
                  {t.scope[s]}
                </Button>
              ))}
            </div>
          ) : (
            <span />
          )}
          {canAct ? (
            <Button
              onClick={() => setStarting(true)}
              data-testid={audit ? 'audit-start' : 'run-start'}
            >
              <Plus aria-hidden />
              {audit ? t.startAudit : t.start}
            </Button>
          ) : null}
        </div>
        <FilterBar
          hasActiveFilters={Boolean(status || critical)}
          onReset={() => filters.set({ status: undefined, critical: undefined })}
        >
          <FilterSelect
            label={t.columns.status}
            value={status || ALL_VALUE}
            onChange={(v) => filters.set({ status: v })}
            options={[
              { value: ALL_VALUE, label: t.allStatuses },
              ...CHECKLIST_RUN_STATUSES.map((s) => ({ value: s, label: m.run.status[s] })),
            ]}
          />
          {audit ? (
            <FilterSelect
              label={t.criticalFilter}
              value={critical ? '1' : ALL_VALUE}
              onChange={(v) => filters.set({ critical: v === '1' ? '1' : undefined })}
              options={[
                { value: ALL_VALUE, label: t.allStatuses },
                { value: '1', label: t.onlyCritical },
              ]}
            />
          ) : null}
        </FilterBar>
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={scope === 'mine' ? t.emptyMine : t.empty}
        emptyDescription={canAct ? (audit ? t.emptyHintAudit : t.emptyHint) : undefined}
        caption={audit ? m.tabs.audits : m.tabs.runs}
        columnClassName={{ executor: 'hidden md:table-cell', branch: 'hidden sm:table-cell' }}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => filters.set({ page: String(p) })}
              onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: undefined })}
              entityLabel={audit ? t.entityAudits : t.entityRuns}
            />
          ) : null
        }
      />
      {starting ? (
        <StartRunDialog
          kind={kind}
          onOpenChange={setStarting}
          {...(organizationId ? { organizationId } : {})}
        />
      ) : null}
    </div>
  );
}
