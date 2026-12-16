import type { AttributionChildLine, AttributionCoachReport } from '@izumrud/shared';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { Money } from '@/components/finance/finance-ui';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

/** Сводка тренера и расшифровка неоплативших детей. Суммы — строки сервера, без арифметики. */
export function CoachBreakdown({
  report,
  error,
  loading,
  onRetry,
}: {
  report: AttributionCoachReport | undefined;
  error?: unknown;
  loading?: boolean;
  onRetry?: () => void;
}) {
  const m = useMessages().pay.attr;
  const columns: DataTableColumn<AttributionChildLine>[] = [
    {
      id: 'child',
      header: m.child,
      cell: ({ row }) => (
        <Link
          to={`/children/${row.original.childId}`}
          className="font-medium text-primary hover:underline"
        >
          {row.original.childName}
        </Link>
      ),
    },
    {
      id: 'service',
      header: m.service,
      cell: ({ row }) => (
        <span>
          {row.original.serviceName}
          <span className="block text-xs text-muted-foreground">{row.original.chargeNumber}</span>
        </span>
      ),
    },
    {
      id: 'charged',
      header: m.charged,
      cell: ({ row }) => <Money value={row.original.charged} />,
    },
    { id: 'paid', header: m.paid, cell: ({ row }) => <Money value={row.original.paid} /> },
    {
      id: 'debt',
      header: m.debt,
      cell: ({ row }) => <Money value={row.original.debt} strong />,
    },
  ];
  const s = report?.summary;
  return (
    <div className="space-y-4" data-testid="coach-breakdown">
      {s ? (
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Stat label={m.expected} value={s.expected} />
          <Stat label={m.actual} value={s.actual} />
          <Stat label={m.difference} value={s.difference} strong />
          <div>
            <dt className="text-muted-foreground">{m.unpaidChildren}</dt>
            <dd className="font-semibold tabular-nums">{s.unpaidChildren}</dd>
          </div>
        </dl>
      ) : null}
      {s && s.actualFromBalance !== '0.00' ? (
        <p className="text-xs text-muted-foreground" data-testid="from-balance-hint">
          {m.fromBalance}: <Money value={s.actualFromBalance} />. {m.fromBalanceHint}
        </p>
      ) : null}
      <h3 className="text-sm font-semibold">{m.childrenTable}</h3>
      <DataTable
        columns={columns}
        data={report?.children}
        getRowId={(r) => r.chargeId}
        isLoading={loading}
        error={error ? toApiError(error) : null}
        onRetry={onRetry}
        emptyTitle={m.noDebtors}
        caption={m.childrenTable}
      />
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>
        <Money value={value} strong={strong} />
      </dd>
    </div>
  );
}
