import {
  CHILD_STATUSES,
  CHILD_STATUS_LABELS,
  CONTACT_TYPE_LABELS,
  MEDICAL_STATUS_LABELS,
  RISK_REASONS,
  RISK_REASON_LABELS,
  type MedicalStatus,
  type MyBaseList,
  type MyBaseRow,
  type RiskReason,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MoreVertical, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { WorkStatusChip } from '@/components/care/WorkStatusChip';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { CrmActionButtons } from '@/components/crm/CrmActionButtons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { workStatusesApi } from '@/shared/api/care-api';
import type { ApiError } from '@/shared/api/errors';
import {
  myBaseApi,
  myBaseKeys,
  type MyBaseListQuery,
  type MyBaseScopeQuery,
} from '@/shared/api/my-base-api';
import { groupsRegistryApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime, formatMoney } from '@/shared/lib/format';
import { AccountingRequestFlow, CommentDialog, ContactDialog } from './MyBaseDialogs';
import { ALL, STICKY_ACTIONS, dateOnly, fill, type MyBaseFilters } from './my-base-logic';

const MEDICAL_TONE: Record<MedicalStatus, StatusTone> = {
  CLEARED: 'success',
  EXPIRING: 'warning',
  NONE: 'danger',
  SUSPENDED: 'warning',
};

const CRM_KINDS = ['CALL', 'MESSAGE'] as const;

type DialogState =
  { kind: 'contact' | 'comment'; row: MyBaseRow } | { kind: 'accounting'; row: MyBaseRow } | null;

/** Причины риска — отдельными отметками (ТЗ 2.4.2); выключенные правила сюда не попадают. */
export function RiskBadges({ reasons }: { reasons: MyBaseRow['riskReasons'] }) {
  const m = useMessages().mb.table;
  if (reasons.length === 0) return <span className="text-muted-foreground">{m.noRisk}</span>;
  return (
    <ul className="flex flex-col items-start gap-1" data-testid="risk-badges">
      {reasons.map((r) => (
        <li key={r.reason} className="max-w-56">
          <StatusBadge tone="danger" label={RISK_REASON_LABELS[r.reason]} />
          {r.detail ? (
            <span className="block text-xs break-words text-muted-foreground">{r.detail}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Легенда: правила, выключенные настройками, — «правило отключено», а не «нет риска». */
export function DisabledRulesLegend({ rules }: { rules: MyBaseList['disabledRiskRules'] }) {
  const m = useMessages().mb.legend;
  if (rules.length === 0) return null;
  return (
    <section
      className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"
      aria-label={m.title}
      data-testid="disabled-rules-legend"
    >
      <p className="font-medium text-foreground/80">{m.title}</p>
      <p>{m.hint}</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
        {rules.map((r) => (
          <li key={r.reason} title={r.message}>
            {RISK_REASON_LABELS[r.reason]} — {m.disabled}
            <span className="sr-only"> ({r.message})</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NextAction({ row }: { row: MyBaseRow }) {
  const m = useMessages().mb.table;
  const a = row.nextAction;
  if (!a) return <span className="text-muted-foreground">{m.noNextAction}</span>;
  return (
    <div
      className={cn(
        'max-w-56 rounded-md px-1.5 py-1',
        a.overdue && 'bg-red-50 text-red-800 ring-1 ring-red-600/20',
      )}
      data-testid="next-action"
      data-overdue={a.overdue ? 'true' : 'false'}
    >
      <span className="block break-words">{a.title}</span>
      <span className="flex flex-wrap items-center gap-1 text-xs">
        {a.dueOn ? fill(m.dueOn, { date: dateOnly(a.dueOn) }) : m.noDue}
        {a.overdue ? <StatusBadge tone="danger" label={m.overdue} /> : null}
      </span>
    </div>
  );
}

export function MyBaseChildren({
  filters,
  scope,
  canManage,
  update,
}: {
  filters: MyBaseFilters;
  scope: MyBaseScopeQuery;
  canManage: boolean;
  update: (patch: Partial<Record<string, string | undefined>>) => void;
}) {
  const messages = useMessages();
  const m = messages.mb;
  const [dialog, setDialog] = useState<DialogState>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const common = useMessages().common;
  const query: MyBaseListQuery = {
    ...scope,
    groupId: filters.groupId,
    childStatus: filters.childStatus,
    riskReason: filters.riskReason,
    workStatusId: filters.workStatusId,
    overdueAction: filters.overdueAction || undefined,
    q: filters.q || undefined,
    page: filters.page,
    pageSize: filters.pageSize,
  };
  const list = useQuery<MyBaseList, ApiError>({
    queryKey: myBaseKeys.list(query),
    queryFn: () => myBaseApi.list(query),
    enabled: Boolean(scope.organizationId),
    placeholderData: keepPreviousData,
  });
  const groups = useQuery({
    queryKey: ['group-registry', 'my-base', scope.branchId ?? null],
    queryFn: () =>
      groupsRegistryApi.list({ branchId: scope.branchId, status: 'ACTIVE', pageSize: 100 }),
    retry: false,
    staleTime: 60_000,
  });
  const workStatuses = useQuery({
    queryKey: ['work-statuses', 'all'],
    queryFn: () => workStatusesApi.list(true),
    retry: false,
    staleTime: 60_000,
  });
  const disabled = new Set<RiskReason>((list.data?.disabledRiskRules ?? []).map((r) => r.reason));

  const columns = useMemo<DataTableColumn<MyBaseRow>[]>(
    () => [
      {
        id: 'child',
        header: `${m.table.child} · ${m.table.branch}`,
        cell: ({ row }) => (
          <div className="min-w-40">
            <Link
              to={`/children/${row.original.child.id}`}
              className="font-medium text-primary hover:underline"
            >
              {row.original.child.fullName}
            </Link>
            <span className="block text-xs text-muted-foreground">
              {row.original.child.code} · {CHILD_STATUS_LABELS[row.original.child.status]}
            </span>
            <span className="block text-xs text-muted-foreground">
              {row.original.branches.map((b) => b.name).join(', ') || '—'}
            </span>
            {scope.adminId === 'all' ? (
              <span className="block text-xs text-muted-foreground">
                {m.table.responsible}:{' '}
                {row.original.responsible.map((r) => r.fullName).join(', ') || '—'}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'risk',
        header: m.table.risk,
        cell: ({ row }) => <RiskBadges reasons={row.original.riskReasons} />,
      },
      {
        id: 'nextAction',
        header: m.table.nextAction,
        cell: ({ row }) => <NextAction row={row.original} />,
      },
      {
        id: 'workStatus',
        header: m.table.workStatus,
        cell: ({ row }) => {
          const w = row.original.workStatus;
          if (!w) return <span className="text-muted-foreground">{m.table.noWorkStatus}</span>;
          return (
            <span className="flex flex-col items-start gap-0.5">
              <WorkStatusChip status={w} />
              {w.task ? (
                <Link className="text-xs text-primary hover:underline" to={`/tasks/${w.task.id}`}>
                  {w.task.number}
                </Link>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'debt',
        header: m.table.debt,
        cell: ({ row }) =>
          /^0+(\.0+)?$/.test(row.original.debt) ? (
            <span className="text-muted-foreground">{m.table.noDebt}</span>
          ) : (
            <span className="font-medium whitespace-nowrap text-red-700 tabular-nums">
              {formatMoney(row.original.debt)}
            </span>
          ),
      },
      {
        id: 'attendance',
        header: m.table.attendance,
        cell: ({ row }) => {
          const a = row.original.attendance;
          if (a.total === 0)
            return <span className="text-muted-foreground">{m.table.attendanceNoLessons}</span>;
          return (
            <span className="whitespace-nowrap">
              <span className="font-medium tabular-nums">{a.percent} %</span>
              <span className="block text-xs text-muted-foreground">
                {fill(m.table.attendanceValue, { present: a.present, total: a.total })}{' '}
                {fill(m.table.attendanceWindow, { days: a.windowDays })}
              </span>
            </span>
          );
        },
      },
      {
        id: 'medical',
        header: m.table.medical,
        cell: ({ row }) => (
          <StatusBadge
            tone={MEDICAL_TONE[row.original.medical.status]}
            label={MEDICAL_STATUS_LABELS[row.original.medical.status]}
          />
        ),
      },
      {
        id: 'lastContact',
        header: m.table.lastContact,
        cell: ({ row }) => {
          const c = row.original.lastContact;
          if (!c) return <span className="text-muted-foreground">{m.table.noContact}</span>;
          return (
            <div className="max-w-52">
              <span className="block text-xs text-muted-foreground">
                {formatDateTime(c.at)} · {CONTACT_TYPE_LABELS[c.type]}
              </span>
              <span className="block break-words">{c.result}</span>
              {c.admin ? (
                <span className="block text-xs text-muted-foreground">{c.admin.fullName}</span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'groups',
        header: m.table.groups,
        cell: ({ row }) =>
          row.original.groups.length ? (
            <ul className="min-w-32 space-y-0.5">
              {row.original.groups.map((g) => (
                <li key={g.id}>{g.name}</li>
              ))}
            </ul>
          ) : (
            '—'
          ),
      },
      {
        id: 'services',
        header: m.table.services,
        cell: ({ row }) =>
          row.original.services.length ? (
            <ul className="min-w-36 space-y-0.5">
              {row.original.services.map((s) => (
                <li key={s.id}>{s.name}</li>
              ))}
            </ul>
          ) : (
            '—'
          ),
      },
      {
        id: 'actions',
        header: m.table.actions,
        cell: ({ row }) => {
          const r = row.original;
          return (
            <div className="flex items-center gap-1">
              {canManage ? (
                <CrmActionButtons
                  childId={r.child.id}
                  branchId={r.branches[0]?.id}
                  kinds={CRM_KINDS}
                  className="flex-nowrap gap-1"
                  organizationId={scope.organizationId}
                  showHint={false}
                />
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${m.rowActions.more}: ${r.child.fullName}`}
                  >
                    <MoreVertical aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link to={`/children/${r.child.id}`}>{m.rowActions.open}</Link>
                  </DropdownMenuItem>
                  {canManage ? (
                    <>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: 'contact', row: r })}>
                        {m.rowActions.contact}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: 'comment', row: r })}>
                        {m.rowActions.comment}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setDialog({ kind: 'accounting', row: r })}>
                        {m.rowActions.accounting}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [m, canManage, scope.adminId, scope.organizationId],
  );

  const hasActive = Boolean(
    filters.q ||
    filters.groupId ||
    filters.childStatus ||
    filters.riskReason ||
    filters.workStatusId ||
    filters.overdueAction,
  );
  const groupOptions = groups.data?.items ?? [];
  const activeCount = [
    filters.groupId,
    filters.childStatus,
    filters.riskReason,
    filters.workStatusId,
    filters.overdueAction,
  ].filter(Boolean).length;

  return (
    <section className="min-w-0 space-y-3" aria-label={m.tabs.CHILDREN}>
      <FilterBar
        hasActiveFilters={hasActive}
        onReset={() =>
          update({
            q: undefined,
            groupId: undefined,
            childStatus: undefined,
            riskReason: undefined,
            workStatusId: undefined,
            overdueAction: undefined,
          })
        }
      >
        <SearchInput
          value={filters.q}
          onChange={(v) => update({ q: v.trim() || undefined })}
          label={m.filters.search}
          placeholder={m.filters.searchPlaceholder}
          className="sm:w-64"
        />
        <Button
          type="button"
          variant="outline"
          className="sm:hidden"
          aria-expanded={filtersOpen}
          aria-controls="my-base-filter-fields"
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <SlidersHorizontal aria-hidden />
          {common.filters}
          {activeCount ? (
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {activeCount}
            </span>
          ) : null}
        </Button>
        {/* На телефоне фильтры свёрнуты за кнопкой «Фильтры»; от sm — в строку, как раньше. */}
        <div
          id="my-base-filter-fields"
          className={cn('flex flex-col gap-2 sm:contents', filtersOpen ? '' : 'max-sm:hidden')}
        >
          {groups.isSuccess ? (
            <FilterSelect
              label={m.filters.group}
              value={filters.groupId ?? ALL}
              onChange={(v) => update({ groupId: v === ALL ? undefined : v })}
              options={[
                { value: ALL, label: m.filters.allGroups },
                ...groupOptions.map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
          ) : null}
          <FilterSelect
            label={m.filters.childStatus}
            value={filters.childStatus ?? ALL}
            onChange={(v) => update({ childStatus: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: m.filters.allStatuses },
              ...CHILD_STATUSES.map((s) => ({ value: s, label: CHILD_STATUS_LABELS[s] })),
            ]}
          />
          <FilterSelect
            label={m.filters.riskReason}
            value={filters.riskReason ?? ALL}
            onChange={(v) => update({ riskReason: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: m.filters.noRiskFilter },
              { value: 'ANY', label: m.filters.anyRiskReason },
              ...RISK_REASONS.map((r) => ({
                value: r,
                label: disabled.has(r)
                  ? `${RISK_REASON_LABELS[r]} (${m.legend.disabled})`
                  : RISK_REASON_LABELS[r],
              })),
            ]}
          />
          {workStatuses.isSuccess ? (
            <FilterSelect
              label={m.filters.workStatus}
              value={filters.workStatusId ?? ALL}
              onChange={(v) => update({ workStatusId: v === ALL ? undefined : v })}
              options={[
                { value: ALL, label: m.filters.allWorkStatuses },
                ...workStatuses.data.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          ) : null}
          <FilterSelect
            label={m.filters.overdue}
            value={filters.overdueAction ? 'true' : ALL}
            onChange={(v) => update({ overdueAction: v === 'true' ? 'true' : undefined })}
            options={[
              { value: ALL, label: m.filters.overdueAll },
              { value: 'true', label: m.filters.overdueOnly },
            ]}
          />
        </div>
      </FilterBar>

      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.child.id}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        caption={m.table.caption}
        columnClassName={STICKY_ACTIONS}
        emptyTitle={m.table.empty}
        emptyDescription={m.table.emptyDescription}
        footer={
          list.data && list.data.meta.total > 0 ? (
            <Pagination
              page={list.data.meta.page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              entityLabel={m.table.entity}
              onPageChange={(p) => update({ page: String(p) })}
              onPageSizeChange={(s) => update({ pageSize: String(s) })}
            />
          ) : null
        }
      />
      {list.data ? <DisabledRulesLegend rules={list.data.disabledRiskRules} /> : null}

      {dialog?.kind === 'contact' ? (
        <ContactDialog child={dialog.row.child} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'comment' ? (
        <CommentDialog child={dialog.row.child} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'accounting' ? (
        <AccountingRequestFlow
          child={{
            id: dialog.row.child.id,
            fullName: dialog.row.child.fullName,
            branches: dialog.row.branches,
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
