import { PERMISSIONS, type PayoutStatus, type PayrollPayoutRegisterItem } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useOrgScope } from '@/components/care/use-org-scope';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { payrollPayoutsApi } from '@/shared/api/payroll-payouts-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { PayoutStatusBadge, PeriodStatusBadge } from '../accruals/accruals-ui';
import { ExportButton } from '../reports/ExportButton';
import { readAccrualMonth } from '../reports/export-utils';
import { currentMonth } from '../settings/payroll-format';
import { MONTH_RE } from '../settings/payroll-validation';
import { PAYOUT_STATUS_ORDER } from './payout-utils';

/**
 * Вкладка «Выплаты» (ТЗ 2.3.16): сводка статусов выплат по ведомостям периода (количества — из ответа
 * сервера, фильтр payoutStatus) и реестр операций выплат/отмен. Регистрация — в карточке ведомости.
 */
export function PayoutsTab() {
  const pay = useMessages().pay;
  const m = useMessages().payPay.register;
  const b = useMessages().payPay.block;
  const { can } = useAuth();
  const canRead = can(PERMISSIONS.PAYROLL_READ);
  const canExport = can(PERMISSIONS.PAYROLL_EXPORT);
  const scope = useOrgScope(PERMISSIONS.PAYROLL_READ);
  const [params, setParams] = useSearchParams();
  const month = readAccrualMonth(params);
  const organizationId = scope.organizationId;
  const enabled = canRead && !!organizationId;
  const period = useQuery({
    queryKey: ['payroll-calc', 'period', organizationId, month],
    queryFn: () => payrollCalcApi.period(organizationId, month),
    enabled,
  });
  const hasRun = !!period.data?.currentRunId;
  // Количества ведомостей по статусу выплаты — агрегат сервера (null, пока период не утверждён).
  const counts = period.data?.payoutCounts ?? null;
  const register = useQuery({
    queryKey: ['payroll-payouts', 'register', organizationId, month],
    queryFn: () => payrollPayoutsApi.periodPayouts(month, { organizationId }),
    enabled: enabled && hasRun,
  });

  const statementHref = (statementId: string) => {
    const p = new URLSearchParams();
    p.set('tab', 'accruals');
    p.set('amonth', month);
    p.set('statement', statementId);
    return `/payroll?${p.toString()}`;
  };

  const columns = useMemo<DataTableColumn<PayrollPayoutRegisterItem>[]>(
    () => [
      {
        id: 'employee',
        header: m.employee,
        cell: ({ row }) => (
          <div className="min-w-40">
            <div className="break-words font-medium">{row.original.employeeName}</div>
            <div className="text-xs text-muted-foreground">№ {row.original.personnelNumber}</div>
          </div>
        ),
      },
      {
        id: 'operation',
        header: m.operation,
        cell: ({ row }) => (
          <div className="flex min-w-32 flex-wrap items-center gap-1.5">
            <span>{row.original.kind === 'REVERSAL' ? b.reversal : b.payout}</span>
            {row.original.reversed ? <StatusBadge label={b.reversed} tone="neutral" /> : null}
            {row.original.reason ? (
              <span className="block w-full break-words text-xs text-muted-foreground">
                {row.original.reason}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'amount',
        header: m.amount,
        cell: ({ row }) => <Money value={row.original.amount} strong />,
      },
      { id: 'paidOn', header: m.paidOn, cell: ({ row }) => formatDate(row.original.paidOn) },
      {
        id: 'method',
        header: m.method,
        cell: ({ row }) => (
          <div className="min-w-28 break-words">
            {row.original.kind === 'PAYOUT' ? row.original.method : '—'}
            {row.original.reference ? (
              <div className="text-xs text-muted-foreground">{row.original.reference}</div>
            ) : null}
          </div>
        ),
      },
      {
        id: 'author',
        header: m.author,
        cell: ({ row }) => (
          <div className="min-w-32 text-xs">
            <div>{row.original.authorName ?? '—'}</div>
            <div className="text-muted-foreground">{formatDateTime(row.original.createdAt)}</div>
          </div>
        ),
      },
      {
        id: 'statement',
        header: m.statement,
        cell: ({ row }) => (
          <Link
            to={statementHref(row.original.statementId)}
            aria-label={m.openFor(row.original.employeeName)}
            className="whitespace-nowrap text-primary underline-offset-2 hover:underline"
          >
            {m.open}
          </Link>
        ),
      },
    ],
    // statementHref зависит только от month.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [m, b, month],
  );

  if (!canRead) return <EmptyState title={m.noRights} />;
  if (scope.branches.isPending) return <LoadingSkeleton variant="table" />;
  if (scope.branches.isError)
    return (
      <ErrorState
        description={toApiError(scope.branches.error).message}
        onRetry={() => void scope.branches.refetch()}
      />
    );
  if (!organizationId) return <EmptyState title={pay.noOrganization} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={pay.organization}
            value={organizationId}
            onChange={(v) => scope.setOrganizationId(v)}
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="payouts-month">{pay.acc.period.month}</Label>
          <Input
            id="payouts-month"
            type="month"
            value={month}
            max={currentMonth()}
            onChange={(e) =>
              MONTH_RE.test(e.target.value) &&
              setParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  next.set('amonth', e.target.value);
                  return next;
                },
                { replace: true },
              )
            }
            className="h-12 rounded-xl"
          />
        </div>
        {canExport && hasRun ? (
          <div className="ml-auto">
            <ExportButton
              month={month}
              kind="payouts"
              query={{ organizationId }}
              label={m.exportRegister}
            />
          </div>
        ) : null}
      </div>
      {period.isPending ? <LoadingSkeleton variant="card" /> : null}
      {period.isError ? (
        <ErrorState
          title={pay.acc.period.loadFailed}
          description={toApiError(period.error).message}
          onRetry={() => void period.refetch()}
        />
      ) : null}
      {period.data ? (
        <section
          aria-labelledby="payouts-summary-title"
          className="space-y-3 rounded-xl border bg-card p-4"
          data-testid="payouts-status-summary"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="payouts-summary-title" className="text-base font-semibold">
              {m.summary}
            </h2>
            <PeriodStatusBadge status={period.data.status} />
          </div>
          {!hasRun ? (
            <p className="text-sm text-muted-foreground">{m.noRun}</p>
          ) : !counts ? (
            <p className="text-sm text-muted-foreground">{m.summaryNone}</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">{m.summaryHint}</p>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {PAYOUT_STATUS_ORDER.map((s: PayoutStatus) => {
                  return (
                    <li
                      key={s}
                      className="flex items-center justify-between gap-2 rounded-lg border p-3"
                      data-testid={`payout-count-${s}`}
                    >
                      <PayoutStatusBadge status={s} />
                      <span className="text-lg font-semibold tabular-nums">{counts[s] ?? 0}</span>
                    </li>
                  );
                })}
              </ul>
              {period.data.totals ? (
                <p className="text-sm">
                  {pay.acc.period.net}: <Money value={period.data.totals.net} strong />
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
      {hasRun ? (
        <section aria-labelledby="payouts-register-title" className="space-y-2">
          <h2 id="payouts-register-title" className="text-base font-semibold">
            {m.title}
          </h2>
          <DataTable
            columns={columns}
            data={register.data}
            getRowId={(r) => r.id}
            isLoading={register.isPending}
            error={register.isError ? toApiError(register.error) : null}
            onRetry={() => void register.refetch()}
            emptyTitle={m.empty}
            emptyDescription={m.emptyHint}
            caption={m.caption}
          />
        </section>
      ) : null}
    </div>
  );
}
