import { PAY_TYPE_LABELS, type PayslipListItem } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText, UserX } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { toApiError } from '@/shared/api/errors';
import { payrollPayoutsApi } from '@/shared/api/payroll-payouts-api';
import { useMessages } from '@/shared/i18n';
import { PayoutStatusBadge } from '@/pages/payroll/accruals/accruals-ui';
import { formatMonthLabel } from '@/pages/payroll/settings/payroll-format';
import { PayslipDetailView } from './PayslipDetailView';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * «Мой расчётный лист» (ТЗ 2.3.17). Запросы — только к /payroll/me/payslips*: сервер сам ограничивает
 * выдачу собственными утверждёнными ведомостями; id из URL используется только с этими endpoint’ами.
 */
export function MyPayslipsPage() {
  const m = useMessages().payPay.payslip;
  const { id } = useParams();
  if (id !== undefined) {
    return (
      <div className="space-y-5">
        <PageHeader title={m.title} description={m.subtitle} />
        <Button asChild variant="outline" size="sm">
          <Link to="/me/payslips">
            <ArrowLeft className="size-4" aria-hidden />
            {m.back}
          </Link>
        </Button>
        {UUID_RE.test(id) ? (
          <PayslipDetailView id={id} />
        ) : (
          <EmptyState icon={FileText} title={m.notFound} />
        )}
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      <PayslipList />
    </div>
  );
}

function PayslipList() {
  const m = useMessages().payPay.payslip;
  const q = useQuery({
    queryKey: ['payroll-payouts', 'me', 'payslips'],
    queryFn: () => payrollPayoutsApi.myPayslips(),
    retry: false,
  });
  const columns: DataTableColumn<PayslipListItem>[] = [
    {
      id: 'month',
      header: m.period,
      cell: ({ row }) => (
        <span className="font-medium whitespace-nowrap">
          {formatMonthLabel(row.original.month)}
        </span>
      ),
    },
    {
      id: 'payType',
      header: m.payType,
      cell: ({ row }) =>
        row.original.payType ? PAY_TYPE_LABELS[row.original.payType] : m.noPayType,
    },
    { id: 'accrued', header: m.accrued, cell: ({ row }) => <Money value={row.original.accrued} /> },
    { id: 'net', header: m.net, cell: ({ row }) => <Money value={row.original.net} strong /> },
    { id: 'paid', header: m.paid, cell: ({ row }) => <Money value={row.original.paid} /> },
    {
      id: 'status',
      header: m.status,
      cell: ({ row }) => <PayoutStatusBadge status={row.original.payoutStatus} />,
    },
    {
      id: 'open',
      header: m.open,
      cell: ({ row }) => (
        <Button asChild size="sm" variant="outline">
          <Link
            to={`/me/payslips/${row.original.id}`}
            aria-label={m.openFor(formatMonthLabel(row.original.month))}
          >
            {m.open}
          </Link>
        </Button>
      ),
    },
  ];
  const err = q.isError ? toApiError(q.error) : null;
  if (q.data?.linked === false)
    return (
      <div data-testid="payslips-not-linked">
        <EmptyState icon={UserX} title={m.notLinkedTitle} description={m.notLinkedText} />
      </div>
    );
  if (q.isPending) return <LoadingSkeleton variant="table" />;
  if (err || !q.data)
    return (
      <ErrorState
        title={m.loadFailed}
        description={err?.message}
        requestId={err?.requestId}
        onRetry={() => void q.refetch()}
      />
    );
  if (q.data.items.length === 0)
    return (
      <div data-testid="payslips-empty">
        <EmptyState icon={FileText} title={m.empty} description={m.emptyText} />
      </div>
    );
  return (
    <DataTable
      columns={columns}
      data={q.data.items}
      getRowId={(r) => r.id}
      caption={m.listLabel}
      emptyTitle={m.empty}
    />
  );
}
