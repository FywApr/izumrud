import { PERMISSIONS, type PnlReport } from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  FileSpreadsheet,
  Loader2,
  Receipt,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { AllocationDialog } from '@/components/pnl/AllocationDialog';
import { FixMonthButton, FixationPanel } from '@/components/pnl/PnlFixation';
import { PnlCorrections } from '@/components/pnl/PnlCorrections';
import { PnlDrillSheet } from '@/components/pnl/PnlDrillSheet';
import { BranchTable, PnlStatement, type DrillTarget } from '@/components/pnl/PnlTables';
import {
  ALL,
  currentMonth,
  isMonth,
  monthToApi,
  type FixationView,
} from '@/components/pnl/pnl-utils';
import { Button } from '@/components/ui/button';
import { MonthField } from '@/components/common/MonthField';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Label } from '@/components/ui/label';
import { useBranchOptions } from '@/pages/employees/employee-queries';
import { pnlApi } from '@/shared/api/pnl-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { saveBlob } from '@/shared/lib/files';
import { actionErrorMessage } from '@/components/pnl/pnl-utils';

const BRANCH_COLUMNS = [
  'charged',
  'chargedQuestioned',
  'recalculations',
  'otherAdjustments',
  'incomeAfterCorrections',
  'paid',
  'refunds',
  'expensesRegistry',
  'expensesPayrollManual',
  'financialResult',
] as const;

const isZero = (v: string | null) => v === null || /^-?0+(\.0+)?$/.test(v);

function PreliminaryBanner() {
  const t = useMessages().pnl;
  return (
    <section
      role="status"
      aria-label={t.preliminaryTitle}
      className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
    >
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="space-y-1 text-sm">
        <h2 className="font-semibold">{t.preliminaryTitle}</h2>
        <p>{t.preliminaryText}</p>
      </div>
    </section>
  );
}

function ReportWarnings({ report }: { report: PnlReport }) {
  const t = useMessages().pnl;
  const items = report.warnings.filter((w) => w.code !== 'CLASSIFICATION_NOT_APPROVED');
  if (items.length === 0 && report.fot === null) return null;
  return (
    <section aria-label={t.warnings} className="space-y-2 text-sm">
      {report.fot ? (
        <p>
          <span className="font-medium">{t.fot.title}:</span> {t.fot[report.fot.status]}
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="space-y-1 text-muted-foreground">
          {items.map((w) => (
            <li key={w.code}>{stripInternalCodes(w.message)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function PnlPage() {
  const m = useMessages();
  const t = m.pnl;
  const { can } = useAuth();
  const scope = useOrganizationScope(PERMISSIONS.PNL_READ);
  const branchesQ = useBranchOptions(PERMISSIONS.PNL_READ);
  const [params, setParams] = useSearchParams();
  const month = isMonth(params.get('month')) ? params.get('month')! : currentMonth();
  const branchId = params.get('branch') ?? '';
  const versionParam = Number(params.get('version'));
  const version = Number.isInteger(versionParam) && versionParam > 0 ? versionParam : undefined;
  const [view, setView] = useState<FixationView>('total');
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [allocOpen, setAllocOpen] = useState(false);

  const branchOptions = useMemo(
    () =>
      (branchesQ.data ?? [])
        .filter((b) => !scope.organizationId || b.organization.id === scope.organizationId)
        .map((b) => ({ value: b.id, label: b.name })),
    [branchesQ.data, scope.organizationId],
  );
  const branch = branchOptions.some((b) => b.value === branchId) ? branchId : '';

  function patch(next: Record<string, string | undefined>) {
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(next)) {
          if (v) p.set(k, v);
          else p.delete(k);
        }
        return p;
      },
      { replace: true },
    );
  }

  const query = {
    ...(scope.organizationParam ? { organizationId: scope.organizationParam } : {}),
    ...(branch ? { branchId: branch } : {}),
    month: monthToApi(month),
    ...(version ? { version } : {}),
  };
  const ready = !scope.isLoading && !scope.error && scope.organizationId !== '';
  const report = useQuery({
    queryKey: ['pnl', 'report', query],
    queryFn: () => pnlApi.report(query),
    enabled: ready,
  });
  const revenue = useQuery({
    queryKey: ['pnl', 'revenue', query],
    queryFn: () => pnlApi.revenue(query),
    enabled: ready && report.isSuccess,
  });
  const excel = useMutation({
    mutationFn: () => pnlApi.revenueExcel(query),
    onSuccess: ({ blob, fileName }) => {
      saveBlob(blob, fileName);
      toast.success(t.actions.excelDone);
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.actions.excelFailed, m)),
  });

  const excelPnl = useMutation({
    mutationFn: () => pnlApi.pnlExcel(query),
    onSuccess: ({ blob, fileName }) => {
      saveBlob(blob, fileName);
      toast.success(t.actions.excelDone);
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.actions.excelFailed, m)),
  });

  const data = report.data;
  const fixed = Boolean(data?.fixation);
  const canFix = can(PERMISSIONS.PNL_FIX);

  const exporting = excel.isPending || excelPnl.isPending;
  const actions = (
    <>
      {can(PERMISSIONS.PNL_EXPORT) ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" disabled={!ready || exporting}>
              {exporting ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <FileSpreadsheet aria-hidden />
              )}
              {exporting ? t.actions.excelWorking : t.actions.export}
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={excelPnl.isPending}
              onSelect={() => excelPnl.mutate()}
              data-testid="pnl-excel-full"
            >
              {t.actions.excelPnl}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={excel.isPending}
              onSelect={() => excel.mutate()}
              data-testid="pnl-excel-revenue"
            >
              {t.actions.excel}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {can(PERMISSIONS.EXPENSES_READ) ? (
        <Button asChild variant="outline">
          <Link to="/expenses">
            <Receipt aria-hidden />
            {t.actions.expenses}
          </Link>
        </Button>
      ) : null}
      {can(PERMISSIONS.PNL_SETTINGS_MANAGE) ? (
        <Button type="button" variant="outline" onClick={() => setAllocOpen(true)}>
          <SlidersHorizontal aria-hidden />
          {t.actions.settings}
        </Button>
      ) : null}
      {canFix && data ? (
        <>
          <Separator orientation="vertical" className="mx-1 hidden h-6 lg:block" />
          <FixMonthButton
            month={month}
            organizationId={scope.organizationParam}
            repeat={fixed}
            nextVersion={(data.fixation?.version ?? 0) + 1}
          />
        </>
      ) : null}
    </>
  );

  let body;
  if (scope.isLoading || (ready && report.isLoading)) body = <LoadingSkeleton variant="table" />;
  else if (scope.error)
    body = (
      <ErrorState error={scope.error} onRetry={() => void scope.refetch()} title={t.loadError} />
    );
  else if (!ready) body = <EmptyState title={t.noOrganization} />;
  else if (report.isError)
    body = (
      <ErrorState title={t.loadError} error={report.error} onRetry={() => void report.refetch()} />
    );
  else if (data) {
    const empty =
      data.rows.length === 0 &&
      isZero(data.totals.incomeAfterCorrections) &&
      isZero(data.totals.expensesTotal) &&
      isZero(data.totals.charged);
    body = (
      <div className="space-y-6">
        {!data.classificationApproved ? <PreliminaryBanner /> : null}
        <ReportWarnings report={data} />
        <FixationPanel
          report={data}
          selectedVersion={version}
          onSelectVersion={(v) => patch({ version: v ? String(v) : undefined })}
        />
        {empty ? (
          <EmptyState title={t.empty} description={t.emptyText} />
        ) : (
          <>
            <PnlStatement
              report={data}
              {...(branch ? { branchId: branch } : {})}
              onDrill={setDrill}
            />
            <section aria-labelledby="pnl-branches-title" className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="pnl-branches-title" className="text-lg font-semibold">
                    {t.byBranch.title}
                  </h2>
                  <p className="text-sm text-muted-foreground">{t.byBranch.text}</p>
                </div>
                {data.totalsFixation ? (
                  <FilterSelect
                    label={t.viewLabel}
                    value={view}
                    className="lg:w-72"
                    onChange={(v) => setView(v as FixationView)}
                    options={[
                      { value: 'atFixation', label: t.cols.atFixation },
                      { value: 'afterFixation', label: t.cols.afterFixation },
                      { value: 'total', label: t.cols.total },
                    ]}
                  />
                ) : null}
              </div>
              {data.rows.length === 0 ? (
                <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {t.byBranch.empty}
                </p>
              ) : (
                <BranchTable
                  caption={t.byBranch.caption}
                  rows={data.rows}
                  totals={data.totals}
                  totalsFixation={data.totalsFixation}
                  columns={BRANCH_COLUMNS.map((key) => ({ key, label: t.figures[key] }))}
                  view={view}
                  unavailable={data.unavailable}
                  onDrill={setDrill}
                />
              )}
            </section>
            <section aria-labelledby="pnl-revenue-title" className="space-y-3">
              <div>
                <h2 id="pnl-revenue-title" className="text-lg font-semibold">
                  {t.revenue.title}
                </h2>
                <p className="text-sm text-muted-foreground">{t.revenue.text}</p>
              </div>
              {revenue.isLoading ? <LoadingSkeleton variant="table" /> : null}
              {revenue.isError ? (
                <ErrorState
                  title={t.loadError}
                  error={revenue.error}
                  onRetry={() => void revenue.refetch()}
                />
              ) : null}
              {revenue.data && revenue.data.rows.length > 0 ? (
                <BranchTable
                  caption={t.revenue.caption}
                  rows={revenue.data.rows}
                  totals={revenue.data.totals}
                  totalsFixation={revenue.data.totalsFixation}
                  columns={revenue.data.columns}
                  view={view}
                  unavailable={revenue.data.unavailable}
                  onDrill={setDrill}
                />
              ) : null}
            </section>
          </>
        )}
        <PnlCorrections
          organizationId={scope.organizationParam}
          branchId={branch || undefined}
          month={month}
          fixation={data.fixation}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.description} actions={actions} />
      <form
        className="flex flex-wrap items-end gap-3"
        aria-label={t.title}
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="space-y-1.5">
          <Label htmlFor="pnl-month" id="pnl-month-label">
            {t.month}
          </Label>
          <MonthField
            size="lg"
            id="pnl-month"
            label={t.month}
            value={month}
            onChange={(v) => isMonth(v) && patch({ month: v, version: undefined })}
          />
        </div>
        <OrganizationSelect
          scope={scope}
          onChange={() => patch({ branch: undefined, version: undefined })}
        />
        <FilterSelect
          label={t.branch}
          value={branch || ALL}
          onChange={(v) => patch({ branch: v === ALL ? undefined : v })}
          options={[{ value: ALL, label: t.allBranches }, ...branchOptions]}
        />
      </form>
      {body}
      <PnlDrillSheet
        target={drill}
        month={month}
        organizationId={scope.organizationParam}
        onClose={() => setDrill(null)}
      />
      {allocOpen ? (
        <AllocationDialog
          open
          onOpenChange={setAllocOpen}
          organizationId={scope.organizationParam}
        />
      ) : null}
    </div>
  );
}
