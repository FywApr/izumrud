import type { AttributionReconciliation, AttributionUnattributedItem } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { toApiError } from '@/shared/api/errors';
import { payrollAttributionApi } from '@/shared/api/payroll-attribution-api';
import { useMessages } from '@/shared/i18n';

/** Сверка атрибуции (свёрнута по умолчанию, запрос только после раскрытия). */
export function ReconciliationBlock({
  month,
  branchId,
  organizationId,
}: {
  month: string;
  branchId?: string;
  organizationId?: string;
}) {
  const m = useMessages().pay.attr.reconciliation;
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ['payroll-attribution', 'reconciliation', month, branchId, organizationId],
    queryFn: () => payrollAttributionApi.reconciliation({ month, branchId, organizationId }),
    enabled: open && !!organizationId,
  });
  return (
    <section className="surface space-y-3 p-4" aria-labelledby="attr-recon-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="attr-recon-title" className="text-base font-semibold">
          {m.title}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls="attr-recon-body"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? m.hide : m.show}
          <ChevronDown className={open ? 'rotate-180' : ''} aria-hidden />
        </Button>
      </div>
      {open ? (
        <div id="attr-recon-body">
          {query.isPending ? <LoadingSkeleton variant="card" /> : null}
          {query.isError ? (
            <ErrorState
              title={m.loadFailed}
              description={toApiError(query.error).message}
              onRetry={() => void query.refetch()}
            />
          ) : null}
          {query.data ? <ReconciliationBody data={query.data} /> : null}
        </div>
      ) : null}
    </section>
  );
}

/** Нулевое расхождение определяется по строке сервера, без арифметики на клиенте. */
const isZero = (v: string) => /^-?0+(\.0+)?$/.test(v);

export function ReconciliationBody({ data }: { data: AttributionReconciliation }) {
  const a = useMessages().pay.attr;
  const m = a.reconciliation;
  const clean =
    isZero(data.allocationsDelta) &&
    data.unattributedItems.length === 0 &&
    data.uncertainHistoryGroupIds.length === 0;
  const rows: [string, string][] = [
    [m.allocationsTotal, data.allocationsTotal],
    [m.attributed, data.attributed],
    [m.unattributable, data.unattributable],
    [m.excludedTrial, data.excludedTrial],
    [m.allocationsDelta, data.allocationsDelta],
    [m.expectedNet, data.expectedNet],
    [m.expectedAttributed, data.expectedAttributed],
    [m.expectedUnattributable, data.expectedUnattributable],
    [m.expectedExcludedTrial, data.expectedExcludedTrial],
    [m.attributedFromBalance, data.attributedFromBalance],
    [m.refundsDoneInfo, data.refundsDoneInfo],
  ];
  const columns: DataTableColumn<AttributionUnattributedItem>[] = [
    { id: 'kind', header: m.kind, cell: ({ row }) => m.itemKind[row.original.kind] },
    { id: 'reason', header: m.reason, cell: ({ row }) => m.itemReason[row.original.reason] },
    {
      id: 'charge',
      header: a.charge,
      cell: ({ row }) => (
        <Link to={`/children/${row.original.childId}`} className="text-primary hover:underline">
          {row.original.chargeNumber}
        </Link>
      ),
    },
    { id: 'amount', header: m.amount, cell: ({ row }) => <Money value={row.original.amount} /> },
  ];
  return (
    <div className="space-y-4" data-testid="reconciliation-body">
      <p
        role="status"
        className={
          clean
            ? 'flex items-center gap-2 text-sm font-medium text-emerald-700'
            : 'flex items-center gap-2 text-sm font-medium text-amber-700'
        }
        data-testid={clean ? 'reconciliation-ok' : 'reconciliation-mismatch'}
      >
        {clean ? (
          <CheckCircle2 className="size-4" aria-hidden />
        ) : (
          <TriangleAlert className="size-4" aria-hidden />
        )}
        {clean ? m.ok : m.mismatch}
      </p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-border/50 py-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>
              <Money value={value} />
            </dd>
          </div>
        ))}
      </dl>
      {data.uncertainHistoryGroupIds.length > 0 ? (
        <div className="text-sm" data-testid="uncertain-groups">
          <h3 className="font-semibold">{m.uncertainGroups}</h3>
          <p className="text-xs text-muted-foreground">{m.uncertainGroupsHint}</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {data.uncertainHistoryGroupIds.map((id) => (
              <li key={id}>
                <Link to={`/groups/${id}`} className="text-primary hover:underline">
                  {id.slice(0, 8)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data.unattributedItems.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{m.itemsTitle}</h3>
          <DataTable
            columns={columns}
            data={data.unattributedItems}
            getRowId={(r) => `${r.kind}:${r.sourceId}`}
            emptyTitle={m.ok}
            caption={m.itemsTitle}
          />
        </div>
      ) : null}
    </div>
  );
}
