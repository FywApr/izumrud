import { DateField } from '@/components/common/DateField';
import {
  FRANCHISE_REPORT_STATUSES,
  FRANCHISE_REPORT_STATUS_LABELS,
  PERMISSIONS,
  type FranchiseReportView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Eye, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { ReportBadges } from './ReportBadges';
import { ReportCreateDialog } from './ReportDialogs';
import { ReportDetailSheet } from './ReportDetail';
import { ALL, isDay, parseStatus, periodLabel, reportKeys } from './report-utils';

/**
 * Реестр отчётов франчайзи (ТЗ 2.5.12, 2.5.18). Без `organizationId` — вид головного офиса с фильтрами
 * организация/тип/период/статус/просрочка/просрочка ответа ГО (всё в URL); с ним — вкладка карточки.
 * Область данных проверяет сервер.
 */
export function ReportsRegistry({ organizationId: fixedOrg }: { organizationId?: string }) {
  const m = useMessages();
  const t = m.frr;
  const { can, canNetwork } = useAuth();
  const [params, setParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  const orgsQuery = useQuery({
    queryKey: reportKeys.organizations,
    queryFn: () => organizationsApi.accessible(PERMISSIONS.FRANCHISE_REPORTS_READ),
    staleTime: 60_000,
    enabled: !fixedOrg,
  });
  const orgs = useMemo(
    () => (orgsQuery.data ?? []).filter((o) => o.type === 'FRANCHISE'),
    [orgsQuery.data],
  );
  const typesQuery = useQuery({
    queryKey: reportKeys.types,
    queryFn: () => franchiseReportsApi.listTypes(),
    staleTime: 60_000,
  });

  const orgParam = params.get('org') ?? '';
  const organizationId = fixedOrg ?? (orgs.some((o) => o.id === orgParam) ? orgParam : '');
  const typeParam = params.get('type') ?? '';
  const typeId = (typesQuery.data ?? []).some((x) => x.id === typeParam) ? typeParam : '';
  const status = parseStatus(params.get('status'));
  const fromRaw = params.get('from');
  const toRaw = params.get('to');
  const from = isDay(fromRaw) ? fromRaw : '';
  const to = isDay(toRaw) ? toRaw : '';
  const overdue = params.get('overdue') === 'true';
  const hqOverdue = params.get('hqOverdue') === 'true';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize') ?? 20) || 20));
  const reportId = params.get('report');

  function patch(next: Record<string, string | undefined>, keepPage = false) {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        if (!keepPage && !('page' in next)) p.delete('page');
        return p;
      },
      { replace: true },
    );
  }

  const listQuery = {
    organizationId: organizationId || undefined,
    typeId: typeId || undefined,
    status,
    overdue: overdue || undefined,
    hqOverdue: hqOverdue || undefined,
    periodFrom: from || undefined,
    periodTo: to || undefined,
    page,
    pageSize,
  };
  const list = useQuery({
    queryKey: reportKeys.list(listQuery),
    queryFn: () => franchiseReportsApi.list(listQuery),
    placeholderData: keepPreviousData,
  });

  const hasFilters = Boolean(
    (!fixedOrg && organizationId) || typeId || status || from || to || overdue || hqOverdue,
  );
  const canCreate =
    canNetwork(PERMISSIONS.FRANCHISE_REPORT_TYPES_MANAGE) &&
    can(PERMISSIONS.FRANCHISE_REPORT_TYPES_MANAGE);
  const createOrgs = fixedOrg
    ? [{ id: fixedOrg, name: list.data?.items[0]?.organizationName ?? '' }]
    : orgs.map((o) => ({ id: o.id, name: o.name }));

  const columns = useMemo<DataTableColumn<FranchiseReportView>[]>(
    () => [
      ...(fixedOrg
        ? []
        : [
            {
              id: 'organization',
              header: t.columns.organization,
              cell: ({ row }: { row: { original: FranchiseReportView } }) => (
                <Link
                  to={`/franchise/${row.original.organizationId}?tab=reports`}
                  className="min-w-36 font-semibold hover:text-primary hover:underline"
                >
                  {row.original.organizationName}
                </Link>
              ),
            } satisfies DataTableColumn<FranchiseReportView>,
          ]),
      {
        id: 'type',
        header: t.columns.type,
        cell: ({ row }) => <span className="block min-w-32">{row.original.typeName}</span>,
      },
      {
        id: 'period',
        header: t.columns.period,
        cell: ({ row }) => <span className="whitespace-nowrap">{periodLabel(row.original)}</span>,
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => <ReportBadges report={row.original} />,
      },
      {
        id: 'due',
        header: t.columns.due,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.dueAt)}</span>
        ),
      },
      {
        id: 'submitted',
        header: t.columns.submitted,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.submittedAt ? formatDateTime(row.original.submittedAt) : '—'}
          </span>
        ),
      },
      {
        id: 'hq',
        header: t.columns.hqDeadline,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.reviewDueAt ? formatDateTime(row.original.reviewDueAt) : '—'}
          </span>
        ),
      },
      {
        id: 'responsible',
        header: t.columns.responsible,
        cell: ({ row }) => row.original.responsibleName ?? '—',
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.columns.actions}</span>,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${t.open}: ${row.original.typeName}, ${periodLabel(row.original)}`}
            onClick={() => patch({ report: row.original.id }, true)}
          >
            <Eye aria-hidden />
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, fixedOrg],
  );

  const forbidden = list.isError && toApiError(list.error).status === 403;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{t.noAutoAccept}</p>
        {canCreate ? (
          <Button
            type="button"
            onClick={() => setCreateOpen(true)}
            disabled={createOrgs.length === 0}
            data-testid="report-create-open"
          >
            <Plus aria-hidden />
            {t.create.open}
          </Button>
        ) : null}
      </div>

      <section className="surface p-4" aria-label={m.common.filters}>
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() =>
            patch({
              org: undefined,
              type: undefined,
              status: undefined,
              from: undefined,
              to: undefined,
              overdue: undefined,
              hqOverdue: undefined,
            })
          }
        >
          {!fixedOrg && orgs.length > 1 ? (
            <FilterSelect
              label={t.filters.organization}
              value={organizationId || ALL}
              onChange={(v) => patch({ org: v === ALL ? undefined : v })}
              options={[
                { value: ALL, label: t.filters.allOrganizations },
                ...orgs.map((o) => ({ value: o.id, label: o.name })),
              ]}
            />
          ) : null}
          <FilterSelect
            label={t.filters.type}
            value={typeId || ALL}
            onChange={(v) => patch({ type: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: t.filters.allTypes },
              ...(typesQuery.data ?? []).map((x) => ({ value: x.id, label: x.name })),
            ]}
          />
          <FilterSelect
            label={t.filters.status}
            value={status ?? ALL}
            onChange={(v) => patch({ status: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: t.filters.all },
              ...FRANCHISE_REPORT_STATUSES.map((s) => ({
                value: s,
                label: FRANCHISE_REPORT_STATUS_LABELS[s],
              })),
            ]}
          />
          <div className="space-y-1">
            <Label htmlFor="rep-from" className="text-xs text-muted-foreground">
              {t.filters.from}
            </Label>
            <DateField
              clearable
              id="rep-from"
              className="h-12 w-full rounded-xl sm:w-44"
              value={from}
              max={to || undefined}
              onChange={(v) => patch({ from: isDay(v) ? v : undefined })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rep-to" className="text-xs text-muted-foreground">
              {t.filters.to}
            </Label>
            <DateField
              clearable
              id="rep-to"
              className="h-12 w-full rounded-xl sm:w-44"
              value={to}
              min={from || undefined}
              onChange={(v) => patch({ to: isDay(v) ? v : undefined })}
            />
          </div>
          <div className="flex items-center gap-2 px-1">
            <Checkbox
              id="rep-overdue"
              checked={overdue}
              onCheckedChange={(c) => patch({ overdue: c === true ? 'true' : undefined })}
            />
            <Label htmlFor="rep-overdue" className="font-normal">
              {t.filters.overdue}
            </Label>
          </div>
          <div className="flex items-center gap-2 px-1">
            <Checkbox
              id="rep-hq-overdue"
              checked={hqOverdue}
              onCheckedChange={(c) => patch({ hqOverdue: c === true ? 'true' : undefined })}
            />
            <Label htmlFor="rep-hq-overdue" className="font-normal">
              {t.filters.hqOverdue}
            </Label>
          </div>
        </FilterBar>
      </section>

      {forbidden ? (
        <ErrorState variant="forbidden" title={t.forbiddenTitle} description={t.forbiddenText} />
      ) : (
        <DataTable
          columns={columns}
          data={list.data?.items}
          getRowId={(r) => r.id}
          isLoading={list.isLoading}
          error={list.error}
          onRetry={() => void list.refetch()}
          emptyTitle={hasFilters ? t.emptyFiltered : t.empty}
          emptyDescription={hasFilters ? undefined : t.emptyHint}
          caption={t.title}
          footer={
            list.data ? (
              <Pagination
                page={list.data.meta.page}
                pageSize={list.data.meta.pageSize}
                total={list.data.meta.total}
                onPageChange={(p) => patch({ page: String(p) }, true)}
                onPageSizeChange={(s) => patch({ pageSize: String(s), page: undefined })}
                entityLabel={t.entity}
              />
            ) : null
          }
        />
      )}

      <ReportDetailSheet id={reportId} onClose={() => patch({ report: undefined }, true)} />
      {createOpen ? (
        <ReportCreateDialog
          organizations={createOrgs}
          onOpenChange={setCreateOpen}
          onCreated={(id) => patch({ report: id }, true)}
        />
      ) : null}
    </div>
  );
}
