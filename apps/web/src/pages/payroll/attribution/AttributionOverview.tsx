import { PERMISSIONS, type AttributionCoachSummary } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { useOrgScope } from '@/components/care/use-org-scope';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Money } from '@/components/finance/finance-ui';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toApiError } from '@/shared/api/errors';
import { payrollAttributionApi } from '@/shared/api/payroll-attribution-api';
import { useMessages } from '@/shared/i18n';
import { currentMonth } from '../settings/payroll-format';
import { CoachBreakdown } from './CoachBreakdown';
import { ReconciliationBlock } from './ReconciliationBlock';

const ALL = 'all';

/** Вкладка «Обзор»: ожидаемая и фактическая оплата по тренерам (ТЗ 2.3.10). */
export function AttributionOverview() {
  const pay = useMessages().pay;
  const m = pay.attr;
  const scope = useOrgScope(PERMISSIONS.PAYROLL_ATTRIBUTION_READ);
  const [month, setMonth] = useState(currentMonth());
  const [branch, setBranch] = useState(ALL);
  const [coach, setCoach] = useState<AttributionCoachSummary | null>(null);
  const organizationId = scope.organizationId;
  const branchOptions = (scope.branches.data ?? []).filter(
    (b) => b.organization.id === organizationId,
  );
  const branchId = branchOptions.some((b) => b.id === branch) ? branch : undefined;
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);

  const list = useQuery({
    queryKey: ['payroll-attribution', 'list', month, branchId, organizationId],
    queryFn: () => payrollAttributionApi.list({ month, branchId, organizationId }),
    enabled: !!organizationId && validMonth,
  });
  const detail = useQuery({
    queryKey: ['payroll-attribution', 'coach', coach?.coachId, month],
    queryFn: () => payrollAttributionApi.coach(coach!.coachId, month),
    enabled: !!coach && validMonth,
  });

  const columns: DataTableColumn<AttributionCoachSummary>[] = [
    {
      id: 'coach',
      header: m.coach,
      cell: ({ row }) => (
        <button
          type="button"
          className="text-left font-medium text-primary hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={`${m.openCoach}: ${row.original.coachName}`}
          onClick={() => setCoach(row.original)}
        >
          {row.original.coachName}
        </button>
      ),
    },
    {
      id: 'expected',
      header: m.expected,
      cell: ({ row }) => <Money value={row.original.expected} />,
    },
    { id: 'actual', header: m.actual, cell: ({ row }) => <Money value={row.original.actual} /> },
    {
      id: 'difference',
      header: m.difference,
      cell: ({ row }) => <Money value={row.original.difference} strong />,
    },
    {
      id: 'unpaid',
      header: m.unpaidChildren,
      cell: ({ row }) => <span className="tabular-nums">{row.original.unpaidChildren}</span>,
    },
  ];

  if (scope.branches.isPending) return <LoadingSkeleton variant="table" />;

  return (
    <div className="space-y-4">
      <p
        className="flex items-start gap-2 rounded-xl border bg-accent/40 p-3 text-sm"
        data-testid="attribution-note"
      >
        <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        {m.note}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {scope.organizations.length > 1 ? (
          <FilterSelect
            label={pay.organization}
            value={organizationId}
            onChange={(v) => {
              scope.setOrganizationId(v);
              setBranch(ALL);
            }}
            options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <FilterSelect
          label={m.branch}
          value={branchId ?? ALL}
          onChange={setBranch}
          options={[
            { value: ALL, label: m.allBranches },
            ...branchOptions.map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <div className="space-y-1.5">
          <Label htmlFor="attr-month">{m.month}</Label>
          <Input
            id="attr-month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-12 rounded-xl"
          />
        </div>
      </div>
      {!organizationId ? (
        <EmptyState title={m.empty} />
      ) : (
        <DataTable
          columns={columns}
          data={validMonth ? list.data?.coaches : []}
          getRowId={(r) => r.coachId}
          isLoading={list.isPending && validMonth}
          error={list.isError ? toApiError(list.error) : null}
          onRetry={() => void list.refetch()}
          emptyTitle={m.empty}
          emptyDescription={m.emptyHint}
          caption={m.tableCaption}
        />
      )}
      <ReconciliationBlock month={month} branchId={branchId} organizationId={organizationId} />
      <Sheet open={coach !== null} onOpenChange={(o) => !o && setCoach(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl" data-testid="coach-sheet">
          <SheetHeader>
            <SheetTitle>{coach?.coachName}</SheetTitle>
            <SheetDescription>{m.detailTitle}</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6">
            <CoachBreakdown
              report={detail.data}
              loading={detail.isPending}
              error={detail.isError ? detail.error : null}
              onRetry={() => void detail.refetch()}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
