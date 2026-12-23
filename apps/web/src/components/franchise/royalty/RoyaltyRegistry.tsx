import { MonthField } from '@/components/common/MonthField';
import {
  PERMISSIONS,
  ROYALTY_STATUSES,
  ROYALTY_STATUS_LABELS,
  type RoyaltyRowView,
  type RoyaltyStatus,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Calculator, Eye } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { KpiCard } from '@/components/common/KpiCard';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { organizationsApi } from '@/shared/api/organizations-api';
import { royaltyApi } from '@/shared/api/royalty-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { BatchRoyaltyDialog } from './BatchRoyaltyDialog';
import { RoyaltyCalculateDialog } from './RoyaltyCalculateDialog';
import { RoyaltyDetailSheet } from './RoyaltyDetail';
import {
  ALL,
  ROYALTY_STATUS_TONE,
  isMonth,
  monthLabel,
  monthToApi,
  royaltyKeys,
} from './royalty-utils';
import { AlertTriangle, Banknote, CircleDollarSign, Scale } from 'lucide-react';

type ListStatus = Exclude<RoyaltyStatus, 'DRAFT'>;
const LIST_STATUSES = ROYALTY_STATUSES.filter((s): s is ListStatus => s !== 'DRAFT');

interface Props {
  /** Закреплённая организация (вкладка карточки франчайзи); без неё — реестр сети с фильтром. */
  organizationId?: string;
}

/**
 * Реестр роялти (ТЗ 2.5.9, 2.5.12): фильтры организация/месяцы/статус/просрочка (в URL), итоги, таблица,
 * предпросмотр и расчёт, карточка начисления. Область данных и права проверяет сервер.
 */
export function RoyaltyRegistry({ organizationId: fixedOrg }: Props) {
  const m = useMessages();
  const t = m.roy;
  const fg = m.fg;
  const { can, canNetwork } = useAuth();
  const [batchOpen, setBatchOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const [calcOpen, setCalcOpen] = useState(false);

  const orgsQuery = useQuery({
    queryKey: royaltyKeys.organizations,
    queryFn: () => organizationsApi.accessible(PERMISSIONS.ROYALTY_READ),
    staleTime: 60_000,
    enabled: !fixedOrg,
  });
  const orgs = useMemo(
    () => (orgsQuery.data ?? []).filter((o) => o.type === 'FRANCHISE'),
    [orgsQuery.data],
  );

  const orgParam = params.get('org') ?? '';
  const organizationId = fixedOrg ?? (orgs.some((o) => o.id === orgParam) ? orgParam : '');
  const fromRaw = params.get('from');
  const toRaw = params.get('to');
  const from = isMonth(fromRaw) ? fromRaw : '';
  const to = isMonth(toRaw) ? toRaw : '';
  const statusRaw = params.get('status');
  const status = LIST_STATUSES.find((s) => s === statusRaw);
  const overdue = params.get('overdue') === 'true';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize') ?? 20) || 20));
  const accrualId = params.get('accrual');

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
    from: from ? monthToApi(from) : undefined,
    to: to ? monthToApi(to) : undefined,
    status,
    overdue: overdue || undefined,
    page,
    pageSize,
  };
  const list = useQuery({
    queryKey: royaltyKeys.list(listQuery),
    queryFn: () => royaltyApi.list(listQuery),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: royaltyKeys.summary(organizationId || undefined),
    queryFn: () => royaltyApi.summary(organizationId || undefined),
  });

  const hasFilters = Boolean((!fixedOrg && organizationId) || from || to || status || overdue);
  const canCalculate = can(PERMISSIONS.ROYALTY_CALCULATE);
  const calcOrgs = fixedOrg
    ? [{ id: fixedOrg, name: list.data?.items[0]?.organization.name ?? '' }]
    : orgs.map((o) => ({ id: o.id, name: o.name }));

  const columns = useMemo<DataTableColumn<RoyaltyRowView>[]>(
    () => [
      ...(fixedOrg
        ? []
        : [
            {
              id: 'organization',
              header: t.columns.organization,
              cell: ({ row }: { row: { original: RoyaltyRowView } }) => (
                <Link
                  to={`/franchise/${row.original.organization.id}`}
                  className="min-w-36 font-semibold hover:text-primary hover:underline"
                >
                  {row.original.organization.name}
                </Link>
              ),
            } satisfies DataTableColumn<RoyaltyRowView>,
          ]),
      {
        id: 'month',
        header: t.columns.month,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{monthLabel(row.original.month)}</span>
        ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <span className="flex flex-wrap gap-1">
            <StatusBadge
              label={ROYALTY_STATUS_LABELS[row.original.status]}
              tone={ROYALTY_STATUS_TONE[row.original.status]}
            />
            {row.original.overdue ? <StatusBadge label={t.flags.overdue} tone="danger" /> : null}
            {row.original.adjusted ? <StatusBadge label={t.flags.adjusted} tone="info" /> : null}
          </span>
        ),
      },
      {
        id: 'accrued',
        header: t.columns.accrued,
        cell: ({ row }) => <Money value={row.original.accrued} />,
      },
      {
        id: 'adjustments',
        header: t.columns.adjustments,
        cell: ({ row }) => <Money value={row.original.adjustments} />,
      },
      {
        id: 'total',
        header: t.columns.total,
        cell: ({ row }) => <Money value={row.original.total} />,
      },
      {
        id: 'paid',
        header: t.columns.paid,
        cell: ({ row }) => <Money value={row.original.paid} />,
      },
      {
        id: 'debt',
        header: t.columns.debt,
        cell: ({ row }) => <Money value={row.original.debt} strong />,
      },
      {
        id: 'due',
        header: t.columns.due,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.dueDate ? formatDate(row.original.dueDate) : '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.columns.actions}</span>,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!row.original.id}
            aria-label={`${t.open}: ${row.original.organization.name}, ${monthLabel(row.original.month)}`}
            onClick={() => row.original.id && patch({ accrual: row.original.id }, true)}
          >
            <Eye aria-hidden />
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, fixedOrg],
  );

  const showForbidden = list.isError && toApiError(list.error).status === 403;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{t.methodNote}</p>
        {canCalculate ? (
          <div className="flex flex-wrap gap-2">
            {!fixedOrg && canNetwork(PERMISSIONS.ROYALTY_CALCULATE) ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setBatchOpen(true)}
                data-testid="royalty-batch-open"
              >
                <Calculator aria-hidden />
                {fg.batch.open}
              </Button>
            ) : null}
            <Button
              type="button"
              onClick={() => setCalcOpen(true)}
              disabled={!fixedOrg && orgs.length === 0}
              data-testid="royalty-calc-open"
            >
              <Calculator aria-hidden />
              {t.calculate}
            </Button>
          </div>
        ) : null}
      </div>

      <section aria-label={t.summary.label} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title={t.summary.accrued}
          icon={Banknote}
          tone="teal"
          loading={summary.isLoading}
          value={summary.data ? formatMoney(summary.data.accrued) : '—'}
          hint={summary.data ? t.summary.rows(summary.data.rows) : undefined}
        />
        <KpiCard
          title={t.summary.paid}
          icon={CircleDollarSign}
          tone="emerald"
          loading={summary.isLoading}
          value={summary.data ? formatMoney(summary.data.paid) : '—'}
          hint={
            summary.data
              ? `${t.summary.adjustments}: ${formatMoney(summary.data.adjustments)}`
              : undefined
          }
        />
        <KpiCard
          title={t.summary.debt}
          icon={Scale}
          tone="amber"
          loading={summary.isLoading}
          value={summary.data ? formatMoney(summary.data.debt) : '—'}
        />
        <KpiCard
          title={t.summary.overdueDebt}
          icon={AlertTriangle}
          tone="rose"
          loading={summary.isLoading}
          value={summary.data ? formatMoney(summary.data.overdueDebt) : '—'}
          hint={summary.data ? t.summary.overdueCount(summary.data.overdueCount) : undefined}
        />
      </section>
      {summary.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t.summary.loadError}{' '}
          <Button type="button" variant="link" size="sm" onClick={() => void summary.refetch()}>
            {m.common.retry}
          </Button>
        </p>
      ) : null}

      <section className="surface p-4" aria-label={m.common.filters}>
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() =>
            patch({
              org: undefined,
              from: undefined,
              to: undefined,
              status: undefined,
              overdue: undefined,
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
          <div className="space-y-1">
            <Label htmlFor="roy-from" className="text-xs text-muted-foreground">
              {t.filters.from}
            </Label>
            <MonthField
              size="lg"
              id="roy-from"
              label={t.filters.from}
              allowEmpty
              value={from}
              max={to || undefined}
              onChange={(v) => patch({ from: isMonth(v) ? v : undefined })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="roy-to" className="text-xs text-muted-foreground">
              {t.filters.to}
            </Label>
            <MonthField
              size="lg"
              id="roy-to"
              label={t.filters.to}
              allowEmpty
              value={to}
              min={from || undefined}
              onChange={(v) => patch({ to: isMonth(v) ? v : undefined })}
            />
          </div>
          <FilterSelect
            label={t.filters.status}
            value={status ?? ALL}
            onChange={(v) => patch({ status: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: t.filters.all },
              ...LIST_STATUSES.map((s) => ({ value: s, label: ROYALTY_STATUS_LABELS[s] })),
            ]}
          />
          <div className="flex items-center gap-2 px-1">
            <Checkbox
              id="roy-overdue"
              checked={overdue}
              onCheckedChange={(c) => patch({ overdue: c === true ? 'true' : undefined })}
            />
            <Label htmlFor="roy-overdue" className="font-normal">
              {t.filters.overdue}
            </Label>
          </div>
        </FilterBar>
      </section>

      {showForbidden ? (
        <ErrorState variant="forbidden" title={t.forbiddenTitle} description={t.forbiddenText} />
      ) : (
        <DataTable
          columns={columns}
          data={list.data?.items}
          getRowId={(r) => r.id ?? `${r.organization.id}-${r.month}`}
          isLoading={list.isLoading}
          error={list.error}
          onRetry={() => void list.refetch()}
          emptyTitle={t.empty}
          emptyDescription={t.emptyHint}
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

      <RoyaltyDetailSheet id={accrualId} onClose={() => patch({ accrual: undefined }, true)} />
      {batchOpen ? <BatchRoyaltyDialog onOpenChange={setBatchOpen} /> : null}
      {calcOpen ? (
        <RoyaltyCalculateDialog
          organizations={calcOrgs}
          organizationId={fixedOrg}
          onOpenChange={setCalcOpen}
          onOpenAccrual={(id) => patch({ accrual: id }, true)}
        />
      ) : null}
    </div>
  );
}

function Money({ value, strong }: { value: string; strong?: boolean }) {
  return (
    <span className={`whitespace-nowrap tabular-nums ${strong ? 'font-semibold' : ''}`}>
      {formatMoney(value)}
    </span>
  );
}
