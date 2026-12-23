import {
  PERMISSIONS,
  REPORT_LIMITS,
  type ReportDrillColumn,
  type ReportDrillResult,
  type ReportQuery,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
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
import { reportsApi } from '@/shared/api/reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { fill, reportErrorMessage, type DrillTarget } from './report-utils';

const DRILL_PAGE_SIZE = 50;

interface Props {
  query: ReportQuery | undefined;
  target: DrillTarget | null;
  /** Тип показателя ячейки — для форматирования суммы записей. */
  measureType?: 'money' | 'int' | 'decimal';
  onClose: () => void;
}

function useCellRenderer(dataset: string) {
  const { can } = useAuth();
  const t = useMessages().rep.drill;
  return (c: ReportDrillColumn, row: Record<string, string | number | null>) => {
    const v = row[c.key];
    if (v === null || v === undefined || v === '') return '—';
    if (c.type === 'id') {
      // Ссылки только на карточки, у которых есть маршрут и право просмотра; сырые id не показываем.
      if (c.key === 'childId' && can(PERMISSIONS.CHILDREN_READ)) {
        return (
          <Link className="text-primary hover:underline" to={`/children/${String(v)}`}>
            {t.openChild}
          </Link>
        );
      }
      if (c.key === 'id' && dataset === 'charges' && can(PERMISSIONS.FINANCE_CHARGES_READ)) {
        return (
          <Link className="text-primary hover:underline" to={`/finance/charges/${String(v)}`}>
            {t.openCharge}
          </Link>
        );
      }
      return null;
    }
    if (c.type === 'money') return formatMoney(String(v));
    if (c.type === 'date')
      return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? formatDate(String(v)) : String(v);
    return String(v);
  };
}

function DrillBody({
  query,
  target,
  measureType,
}: {
  query: ReportQuery;
  target: DrillTarget;
  measureType?: Props['measureType'];
}) {
  const m = useMessages();
  const t = m.rep.drill;
  const [page, setPage] = useState(1);
  const q = useQuery<ReportDrillResult>({
    queryKey: [
      'reports',
      'drill',
      query,
      target.rowKeys,
      target.columnValue ?? null,
      target.measure,
      page,
    ],
    queryFn: () =>
      reportsApi.drill({
        query,
        rowKeys: target.rowKeys,
        ...(target.columnValue !== undefined ? { columnValue: target.columnValue } : {}),
        measure: target.measure,
        page,
        pageSize: Math.min(DRILL_PAGE_SIZE, REPORT_LIMITS.maxDrillPageSize),
      }),
    placeholderData: keepPreviousData,
  });
  const render = useCellRenderer(query.dataset);

  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError)
    return (
      <ErrorState
        description={reportErrorMessage(q.error, m)}
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  const data = q.data;
  if (!data) return null;
  // Колонки-идентификаторы без ссылки скрываем целиком.
  const visible = data.columns.filter(
    (c) => c.type !== 'id' || data.rows.some((r) => render(c, r) !== null),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t.total}: <span className="tabular-nums">{data.total}</span>
        {data.sum !== null
          ? ` · ${t.sum}: ${measureType === 'money' ? formatMoney(data.sum) : data.sum}`
          : ''}
      </p>
      {data.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t.empty}
        </p>
      ) : (
        <div
          className="surface min-h-0 flex-1 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label={t.title}
        >
          <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                {visible.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className="sticky top-0 bg-muted px-3 py-2 text-left font-medium whitespace-nowrap"
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, i) => (
                <tr key={i}>
                  {visible.map((c) => (
                    <td
                      key={c.key}
                      className={`border-b px-3 py-2 ${c.type === 'money' || c.type === 'int' ? 'text-right tabular-nums' : ''}`}
                    >
                      {render(c, row)}
                    </td>
                  ))}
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
        pageSizeOptions={[DRILL_PAGE_SIZE]}
      />
    </div>
  );
}

/** Боковая панель детализации ячейки: первичные записи, из которых сложено значение. */
export function DrillSheet({ query, target, measureType, onClose }: Props) {
  const t = useMessages().rep.drill;
  const open = target !== null && query !== undefined;
  // Страница сбрасывается при смене ячейки: DrillBody пересоздаётся по ключу.
  const key = target ? JSON.stringify([target.rowKeys, target.columnValue, target.measure]) : '';
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-2 sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{t.title}</SheetTitle>
          <SheetDescription>
            {target
              ? [
                  fill(t.description, { measure: target.columnLabel, row: target.rowLabel }),
                  `= ${target.value}`,
                ].join(' ')
              : ''}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
          {open && query && target ? (
            <DrillBody
              key={key}
              query={query}
              target={target}
              {...(measureType ? { measureType } : {})}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
