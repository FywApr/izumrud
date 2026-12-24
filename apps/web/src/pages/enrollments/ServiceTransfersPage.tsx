import {
  PERMISSIONS,
  SERVICE_PAYMENT_TYPE_LABELS,
  type ServiceTransferRegistryItem,
  type ServiceTransferRegistryPage,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FilterX } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { DateField } from '@/components/common/DateField';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { Button } from '@/components/ui/button';
import { accessBranchesApi } from '@/shared/api/children-api';
import { servicesApi } from '@/shared/api/enrollments-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { EnrollmentsSectionNav } from './EnrollmentsSectionNav';

const ALL = '__all__';
const UTC = { timeZone: 'UTC' } as const;
const PAGE_SIZES = [10, 20, 50, 100];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

type Side = ServiceTransferRegistryItem['from'];

function SideText({ side, noGroup }: { side: Side; noGroup: string }) {
  return (
    <>
      <span className="block font-medium">{side.branch.name}</span>
      <span className="block text-muted-foreground">
        {side.group?.name ?? noGroup}
        {side.coach ? ` · ${side.coach.fullName}` : ''}
      </span>
    </>
  );
}

/**
 * Реестр переводов (У1): когда и откуда ребёнок переведён. Фильтры хранятся в URL; «Мои группы» сужает
 * выборку до детей закреплённых тренеров, область доступа ограничивает сервер.
 */
export function ServiceTransfersPage() {
  const m = useMessages();
  const t = m.home.transfers;
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = PAGE_SIZES.includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const branchId = params.get('branchId') ?? undefined;
  const fromRaw = params.get('from') ?? '';
  const toRaw = params.get('to') ?? '';
  const from = ISO_DATE.test(fromRaw) ? fromRaw : '';
  const to = ISO_DATE.test(toRaw) ? toRaw : '';
  const mine = params.get('mine') === '1';
  const periodValid = !from || !to || from <= to;

  const update = useCallback(
    (patch: Record<string, string | undefined>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || v === '') next.delete(k);
            else next.set(k, v);
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.SERVICES_READ],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.SERVICES_READ),
  });
  const list = useQuery<ServiceTransferRegistryPage, ApiError>({
    queryKey: ['services', 'transfers', { branchId, from, to, mine, page, pageSize }],
    queryFn: () =>
      servicesApi.transfers({
        branchId,
        from: from || undefined,
        to: to || undefined,
        mine: mine || undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
    enabled: periodValid,
  });

  const hasFilters = Boolean(branchId || from || to || mine);
  const rows = list.data?.items ?? [];
  const reset = () => setParams({}, { replace: true });

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.description} />
      <EnrollmentsSectionNav />

      <div role="search" aria-label={m.common.filters} className="surface space-y-3 p-3">
        <MyGroupsToggle value={mine} onChange={(v) => update({ mine: v ? '1' : undefined })} />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
          <FilterSelect
            label={t.branch}
            value={branchId ?? ALL}
            onChange={(v) => update({ branchId: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: t.all },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <div className="space-y-1">
            <span aria-hidden className="block text-xs font-medium text-muted-foreground">
              {t.fromShort}
            </span>
            <DateField
              aria-label={t.from}
              className="w-full lg:w-44"
              value={from}
              max={to || undefined}
              onChange={(v) => update({ from: v })}
            />
          </div>
          <div className="space-y-1">
            <span aria-hidden className="block text-xs font-medium text-muted-foreground">
              {t.toShort}
            </span>
            <DateField
              aria-label={t.to}
              className="w-full lg:w-44"
              value={to}
              min={from || undefined}
              onChange={(v) => update({ to: v })}
            />
          </div>
          {hasFilters ? (
            <Button type="button" variant="ghost" size="sm" onClick={reset}>
              <FilterX aria-hidden />
              {t.reset}
            </Button>
          ) : null}
        </div>
        {periodValid ? null : (
          <p role="alert" className="text-sm text-destructive">
            {t.invalidPeriod}
          </p>
        )}
      </div>

      {!periodValid ? null : list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState
          title={t.loadError}
          error={list.error}
          requestId={list.error.requestId}
          onRetry={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t.empty}
          action={
            hasFilters ? (
              <Button variant="outline" size="sm" onClick={reset}>
                {t.reset}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t.total.replace('{n}', String(list.data?.meta.total ?? rows.length))}
          </p>
          <div className="surface hidden overflow-x-auto md:block">
            <table className="w-full min-w-[900px] text-sm" data-testid="transfers-table">
              <caption className="sr-only">{t.caption}</caption>
              <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
                <tr>
                  {[
                    t.col.date,
                    t.col.child,
                    t.col.paymentType,
                    t.col.from,
                    t.col.to,
                    t.col.reason,
                  ].map((h) => (
                    <th key={h} scope="col" className="h-11 px-3 font-medium first:pl-5 last:pr-5">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.transferId}
                    className="border-t border-border/60 align-top hover:bg-accent/30"
                    data-testid="transfer-row"
                  >
                    <td className="py-3 pr-3 pl-5 whitespace-nowrap tabular-nums">
                      {formatDate(row.transferDate, UTC)}
                    </td>
                    <td className="px-3 py-3">
                      <Link
                        to={`/children/${row.child.id}?tab=services`}
                        className="font-semibold hover:text-primary hover:underline"
                      >
                        {row.child.fullName}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {row.child.code}
                      </span>
                    </td>
                    <td className="px-3 py-3">{SERVICE_PAYMENT_TYPE_LABELS[row.paymentType]}</td>
                    <td className="px-3 py-3">
                      <SideText side={row.from} noGroup={t.noGroup} />
                    </td>
                    <td className="px-3 py-3">
                      <SideText side={row.to} noGroup={t.noGroup} />
                    </td>
                    <td className="py-3 pr-5 pl-3 break-words">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden" aria-label={t.caption}>
            {rows.map((row) => (
              <li
                key={row.transferId}
                className="surface space-y-1 p-3 text-sm"
                data-testid="transfer-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/children/${row.child.id}?tab=services`}
                    className="font-semibold break-words hover:text-primary hover:underline"
                  >
                    {row.child.fullName}
                  </Link>
                  <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                    {formatDate(row.transferDate, UTC)}
                  </span>
                </div>
                <p className="break-words">
                  <span className="text-muted-foreground">{t.col.from}: </span>
                  {row.from.branch.name}, {row.from.group?.name ?? t.noGroup}
                </p>
                <p className="break-words">
                  <span className="text-muted-foreground">{t.col.to}: </span>
                  {row.to.branch.name}, {row.to.group?.name ?? t.noGroup}
                </p>
                <p className="break-words text-muted-foreground">
                  {SERVICE_PAYMENT_TYPE_LABELS[row.paymentType]} · {row.reason}
                </p>
              </li>
            ))}
          </ul>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={list.data?.meta.total ?? 0}
            onPageChange={(p) => update({ page: p === 1 ? undefined : String(p) })}
            onPageSizeChange={(s) =>
              update({ pageSize: s === 20 ? undefined : String(s), page: undefined })
            }
            pageSizeOptions={PAGE_SIZES}
            entityLabel="переводов"
          />
        </>
      )}
    </div>
  );
}
