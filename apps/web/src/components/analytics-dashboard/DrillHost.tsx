import type { KpiChildDrillResult } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DrillSheet } from '@/components/reports/DrillSheet';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { fill, formatByUnit, formatCount } from './kpi-format';
import type { DrillRequest } from './KpiCardView';

const PAGE_SIZE = 50;

function ChildListBody({
  endpoint,
  params,
  branchNames,
}: {
  endpoint: string;
  params: Record<string, string>;
  branchNames: Map<string, string>;
}) {
  const m = useMessages();
  const t = m.ad.drill;
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const q = useQuery<KpiChildDrillResult>({
    queryKey: ['analytics-dashboard', 'child-drill', endpoint, params, page],
    queryFn: () => analyticsDashboardApi.childDrill(endpoint, params, page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  if (!data) return null;
  const showFlag = data.flagged !== null;
  const canOpen = can(PERMISSIONS.CHILDREN_READ);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t.total}: <span className="tabular-nums">{formatCount(data.total)}</span>
        {showFlag ? (
          <>
            {' · '}
            {t.flagged}: <span className="tabular-nums">{formatCount(data.flagged ?? 0)}</span>
          </>
        ) : null}
      </p>
      {data.rows.length === 0 ? (
        <EmptyState title={t.empty} />
      ) : (
        <div
          className="surface min-h-0 flex-1 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label={t.title}
        >
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th scope="col" className="sticky top-0 bg-muted px-3 py-2 text-left font-medium">
                  {t.code}
                </th>
                <th scope="col" className="sticky top-0 bg-muted px-3 py-2 text-left font-medium">
                  {t.branch}
                </th>
                {showFlag ? (
                  <th scope="col" className="sticky top-0 bg-muted px-3 py-2 text-left font-medium">
                    {t.flag}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.childId}>
                  <td className="border-b px-3 py-2 font-medium">
                    {canOpen ? (
                      <Link className="text-primary hover:underline" to={`/children/${r.childId}`}>
                        {r.childCode}
                      </Link>
                    ) : (
                      r.childCode
                    )}
                  </td>
                  <td className="border-b px-3 py-2">
                    {r.branchId ? (branchNames.get(r.branchId) ?? '—') : '—'}
                  </td>
                  {showFlag ? (
                    <td className="border-b px-3 py-2">
                      {r.flag === null ? '—' : r.flag ? t.flagYes : t.flagNo}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onPageChange={setPage}
        pageSizeOptions={[PAGE_SIZE]}
      />
    </div>
  );
}

/**
 * Детализация карточки: `REPORT_DRILL` — существующая панель отчётов (`POST /reports/drill`),
 * `LIST` — список детей по кодам (`GET /analytics/dashboard/drill/:card`).
 */
export function DrillHost({
  request,
  onClose,
  branchNames,
}: {
  request: DrillRequest | null;
  onClose: () => void;
  branchNames: Map<string, string>;
}) {
  const t = useMessages().ad.drill;
  const target = request?.drill.target;
  const reportTarget = useMemo(() => {
    if (!request || request.drill.target.kind !== 'REPORT_DRILL') return null;
    const r = request.drill.target.request;
    return {
      rowKeys: r.rowKeys,
      ...(r.columnValue !== undefined ? { columnValue: r.columnValue } : {}),
      measure: r.measure,
      rowLabel: request.card.label,
      columnLabel: request.drill.label,
      value: request.card.value ? formatByUnit(request.card.value, request.card.unit) : '',
    };
  }, [request]);
  const measureType =
    request?.card.unit === 'MONEY_KZT'
      ? 'money'
      : request?.card.unit === 'COUNT'
        ? 'int'
        : 'decimal';

  return (
    <>
      <DrillSheet
        query={target?.kind === 'REPORT_DRILL' ? target.request.query : undefined}
        target={reportTarget}
        measureType={measureType}
        onClose={onClose}
      />
      <Sheet open={target?.kind === 'LIST'} onOpenChange={(o) => !o && onClose()}>
        <SheetContent side="right" className="w-full gap-2 sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{t.title}</SheetTitle>
            <SheetDescription>
              {request ? fill(t.description, { label: request.drill.label }) : ''}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
            {target?.kind === 'LIST' ? (
              <ChildListBody
                key={`${target.endpoint}|${JSON.stringify(target.params)}`}
                endpoint={target.endpoint}
                params={target.params}
                branchNames={branchNames}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
