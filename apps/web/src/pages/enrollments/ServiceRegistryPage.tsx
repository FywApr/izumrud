import {
  PERMISSIONS,
  SERVICE_PAYMENT_TYPES,
  SERVICE_PAYMENT_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  type ServicePaymentType,
  type ServiceRegistryItem,
  type ServiceRegistryPage as RegistryPageData,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FilterX } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi, servicesApi } from '@/shared/api/enrollments-api';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { EnrollmentsSectionNav } from './EnrollmentsSectionNav';

const ALL = '__all__';
const UTC = { timeZone: 'UTC' } as const;
const PAGE_SIZES = [10, 20, 50, 100];

type RegistryStatus = 'ACTIVE' | 'ENDED' | 'ALL';

function period(row: ServiceRegistryItem) {
  const end = row.endedOn ?? row.plannedEndDate;
  return `${formatDate(row.startDate, UTC)} — ${end ? formatDate(end, UTC) : '…'}`;
}

/**
 * Реестр выданных абонементов (Р3): фильтры на сервере, пагинация, переход в карточку ребёнка и
 * услуги. Цены приходят с сервера и скрыты без права на финансы (null).
 */
export function ServiceRegistryPage() {
  const m = useMessages();
  const r = m.mop.registry;
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = PAGE_SIZES.includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const statusParam = params.get('status');
  const status: RegistryStatus =
    statusParam === 'ENDED' || statusParam === 'ALL' ? statusParam : 'ACTIVE';
  const branchId = params.get('branchId') ?? undefined;
  const groupId = params.get('groupId') ?? undefined;
  const coachId = params.get('coachId') ?? undefined;
  const paymentTypeParam = params.get('paymentType');
  const paymentType = SERVICE_PAYMENT_TYPES.includes(paymentTypeParam as ServicePaymentType)
    ? (paymentTypeParam as ServicePaymentType)
    : undefined;
  const endingThisMonth = params.get('ending') === '1';
  const search = params.get('q') ?? '';
  const mine = params.get('mine') === '1';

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
  const groups = useQuery({
    queryKey: ['groups', 'registry-filter', branchId ?? null],
    queryFn: () => catalogApi.groups({ branchId }),
  });
  const coaches = useQuery({
    queryKey: ['coaches', 'registry-filter', branchId ?? null],
    queryFn: () => catalogApi.coaches({ branchId }),
  });

  const list = useQuery<RegistryPageData, ApiError>({
    queryKey: [
      'services',
      'registry',
      {
        branchId,
        groupId,
        coachId,
        paymentType,
        status,
        endingThisMonth,
        search,
        mine,
        page,
        pageSize,
      },
    ],
    queryFn: () =>
      servicesApi.registry({
        branchId,
        groupId,
        coachId,
        paymentType,
        status,
        endingThisMonth: endingThisMonth || undefined,
        search: search || undefined,
        mine: mine || undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const hasFilters = Boolean(
    branchId ||
    groupId ||
    coachId ||
    paymentType ||
    endingThisMonth ||
    mine ||
    search ||
    status !== 'ACTIVE',
  );
  const rows = list.data?.items ?? [];
  const money = (v: string | null) => (v === null ? r.moneyHidden : formatMoney(v));

  return (
    <div className="space-y-5">
      <PageHeader title={r.title} description={r.description} />
      <EnrollmentsSectionNav />

      <div role="search" aria-label={m.common.filters} className="surface space-y-3 p-3">
        <MyGroupsToggle value={mine} onChange={(v) => update({ mine: v ? '1' : undefined })} />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
          <SearchInput
            value={search}
            onChange={(v) => update({ q: v })}
            placeholder={r.searchPlaceholder}
            label={r.search}
            className="sm:col-span-2 sm:max-w-none lg:min-w-72 lg:flex-[2_1_18rem] [&_input]:h-12 [&_input]:rounded-xl"
          />
          <FilterSelect
            label={r.branch}
            value={branchId ?? ALL}
            onChange={(v) =>
              update({
                branchId: v === ALL ? undefined : v,
                groupId: undefined,
                coachId: undefined,
              })
            }
            options={[
              { value: ALL, label: r.all },
              ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
          <FilterSelect
            label={r.group}
            value={groupId ?? ALL}
            onChange={(v) => update({ groupId: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: r.all },
              ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name })),
            ]}
          />
          <FilterSelect
            label={r.coach}
            value={coachId ?? ALL}
            onChange={(v) => update({ coachId: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: r.all },
              ...(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName })),
            ]}
          />
          <FilterSelect
            label={r.paymentType}
            value={paymentType ?? ALL}
            onChange={(v) => update({ paymentType: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: r.all },
              ...SERVICE_PAYMENT_TYPES.map((t) => ({
                value: t,
                label: SERVICE_PAYMENT_TYPE_LABELS[t],
              })),
            ]}
          />
          <FilterSelect
            label={r.status}
            value={status}
            onChange={(v) => update({ status: v === 'ACTIVE' ? undefined : v })}
            options={(['ACTIVE', 'ENDED', 'ALL'] as const).map((s) => ({
              value: s,
              label: r.statuses[s],
            }))}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={endingThisMonth}
              onCheckedChange={(v) => update({ ending: v === true ? '1' : undefined })}
            />
            {r.endingThisMonth}
          </label>
          {hasFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setParams({}, { replace: true })}
            >
              <FilterX aria-hidden />
              {r.reset}
            </Button>
          ) : null}
        </div>
      </div>

      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState
          title={r.loadError}
          error={list.error}
          requestId={list.error.requestId}
          onRetry={() => void list.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={r.empty}
          action={
            hasFilters ? (
              <Button variant="outline" size="sm" onClick={() => setParams({}, { replace: true })}>
                {r.reset}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <p
            className="text-sm text-muted-foreground"
            aria-live="polite"
            data-testid="registry-total"
          >
            {r.total.replace('{n}', String(list.data?.meta.total ?? rows.length))}
          </p>
          <div className="surface hidden overflow-x-auto md:block">
            <table className="w-full min-w-[960px] text-sm" data-testid="registry-table">
              <caption className="sr-only">{r.caption}</caption>
              <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
                <tr>
                  {[
                    r.col.child,
                    r.col.branch,
                    r.col.group,
                    r.col.coach,
                    r.col.tariff,
                    r.col.paymentType,
                    r.col.status,
                    r.col.period,
                    r.col.price,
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
                    key={row.serviceId}
                    className="border-t border-border/60 align-top hover:bg-accent/30"
                    data-testid="registry-row"
                  >
                    <td className="py-3 pr-3 pl-5">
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
                    <td className="px-3 py-3">{row.branch.name}</td>
                    <td className="px-3 py-3">{row.group?.name ?? '—'}</td>
                    <td className="px-3 py-3">{row.coach?.fullName ?? '—'}</td>
                    <td className="px-3 py-3">
                      <Link
                        to={`/services/${row.serviceId}`}
                        className="hover:text-primary hover:underline"
                        aria-label={`${r.openService}: ${row.tariff.name}, ${row.child.fullName}`}
                      >
                        {row.tariff.name}
                      </Link>
                    </td>
                    <td className="px-3 py-3">{SERVICE_PAYMENT_TYPE_LABELS[row.paymentType]}</td>
                    <td className="px-3 py-3">
                      <StatusBadge
                        label={SERVICE_STATUS_LABELS[row.status]}
                        tone={row.status === 'ACTIVE' ? 'success' : 'neutral'}
                      />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap tabular-nums">{period(row)}</td>
                    <td className="py-3 pr-5 pl-3 whitespace-nowrap tabular-nums">
                      {money(row.finalPrice)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden" aria-label={r.caption}>
            {rows.map((row) => (
              <li
                key={row.serviceId}
                className="surface space-y-1 p-3 text-sm"
                data-testid="registry-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/children/${row.child.id}?tab=services`}
                    className="font-semibold break-words hover:text-primary hover:underline"
                  >
                    {row.child.fullName}
                  </Link>
                  <StatusBadge
                    label={SERVICE_STATUS_LABELS[row.status]}
                    tone={row.status === 'ACTIVE' ? 'success' : 'neutral'}
                  />
                </div>
                <p className="text-muted-foreground">
                  {row.branch.name}
                  {row.group ? ` · ${row.group.name}` : ''}
                  {row.coach ? ` · ${row.coach.fullName}` : ''}
                </p>
                <p>
                  <Link
                    to={`/services/${row.serviceId}`}
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    {row.tariff.name}
                  </Link>
                  {' · '}
                  {SERVICE_PAYMENT_TYPE_LABELS[row.paymentType]}
                </p>
                <p className="flex justify-between gap-2 text-muted-foreground tabular-nums">
                  <span>{period(row)}</span>
                  <span className="font-medium text-foreground">{money(row.finalPrice)}</span>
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
            entityLabel="абонементов"
          />
        </>
      )}
    </div>
  );
}
