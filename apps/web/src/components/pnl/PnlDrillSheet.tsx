import { PERMISSIONS, type PnlDrillItem, type PnlDrillResult } from '@izumrud/shared';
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
import { pnlApi } from '@/shared/api/pnl-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import type { DrillTarget } from './PnlTables';
import { monthToApi } from './pnl-utils';

const PAGE_SIZE = 50;

interface Props {
  target: DrillTarget | null;
  month: string;
  organizationId: string | undefined;
  onClose: () => void;
}

function OperationLink({ item }: { item: PnlDrillItem }) {
  const { can } = useAuth();
  const t = useMessages().pnl.drill;
  const text = item.number ?? '—';
  if (item.entity === 'CHARGE' && can(PERMISSIONS.FINANCE_CHARGES_READ)) {
    return (
      <Link
        className="text-primary hover:underline"
        to={`/finance/charges/${item.id}`}
        aria-label={`${t.openCharge} ${text}`}
      >
        {text}
      </Link>
    );
  }
  return <span>{text}</span>;
}

function DrillBody({
  target,
  month,
  organizationId,
}: Omit<Props, 'onClose'> & { target: DrillTarget }) {
  const m = useMessages();
  const t = m.pnl.drill;
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const q = useQuery<PnlDrillResult>({
    queryKey: ['pnl', 'drill', organizationId, month, target, page],
    queryFn: () =>
      pnlApi.drill({
        ...(organizationId ? { organizationId } : {}),
        ...(target.branchId ? { branchId: target.branchId } : {}),
        ...(target.directionId ? { directionId: target.directionId } : {}),
        month: monthToApi(month),
        metric: target.metric,
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError)
    return <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />;
  const data = q.data;
  if (!data) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <p className="text-sm text-muted-foreground" data-testid="drill-sum">
        {t.sumOfRecords}:{' '}
        <span className="font-medium tabular-nums">{formatMoney(data.totalAmount)}</span>
        {data.totalAmount && target.value === formatMoney(data.totalAmount)
          ? ` · ${t.matches}`
          : ''}
      </p>
      {data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t.empty}
        </p>
      ) : (
        <div
          className="surface min-h-0 flex-1 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label={t.caption}
        >
          <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead>
              <tr>
                {[t.date, t.number, t.operation, t.child, t.branch, t.amount].map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    className={`sticky top-0 bg-muted px-3 py-2 font-medium whitespace-nowrap ${i === 5 ? 'text-right' : 'text-left'}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((it) => (
                <tr key={`${it.entity}-${it.id}`}>
                  <td className="border-t px-3 py-2 whitespace-nowrap">{formatDate(it.date)}</td>
                  <td className="border-t px-3 py-2 whitespace-nowrap">
                    <OperationLink item={it} />
                  </td>
                  <td className="border-t px-3 py-2">{it.label}</td>
                  <td className="border-t px-3 py-2">
                    {it.childId && can(PERMISSIONS.CHILDREN_READ) ? (
                      <Link className="text-primary hover:underline" to={`/children/${it.childId}`}>
                        {it.childName ?? t.openChild}
                      </Link>
                    ) : (
                      (it.childName ?? '—')
                    )}
                  </td>
                  <td className="border-t px-3 py-2">{it.branchName ?? '—'}</td>
                  <td
                    className={`border-t px-3 py-2 text-right tabular-nums whitespace-nowrap ${it.amount.startsWith('-') ? 'text-rose-600' : ''}`}
                  >
                    {formatMoney(it.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        page={data.meta.page}
        pageSize={data.meta.pageSize}
        total={data.meta.total}
        onPageChange={setPage}
        pageSizeOptions={[PAGE_SIZE]}
      />
    </div>
  );
}

/** Боковая панель: первичные операции за ячейкой отчёта (сумма выборки равна значению ячейки). */
export function PnlDrillSheet({ target, month, organizationId, onClose }: Props) {
  const t = useMessages().pnl.drill;
  const key = target ? JSON.stringify(target) : '';
  return (
    <Sheet open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-2 sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{t.title}</SheetTitle>
          <SheetDescription>
            {target ? t.description(target.label, target.value) : ''}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
          {target ? (
            <DrillBody key={key} target={target} month={month} organizationId={organizationId} />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
