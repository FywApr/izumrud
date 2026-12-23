import { PERMISSIONS, type ExpenseView } from '@izumrud/shared';
import { MonthField } from '@/components/common/MonthField';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Download, History, ListTree, Plus, SlidersHorizontal, TrendingUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { AllocationDialog } from '@/components/pnl/AllocationDialog';
import { ExpenseCategoriesDialog } from '@/components/pnl/ExpenseCategoriesDialog';
import { ExpenseCreateDialog } from '@/components/pnl/ExpenseCreateDialog';
import { ExpenseDetailSheet } from '@/components/pnl/ExpenseDetailSheet';
import { ExpenseReverseDialog } from '@/components/pnl/ExpenseReverseDialog';
import { ALL, actionErrorMessage, isMonth } from '@/components/pnl/pnl-utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useBranchOptions } from '@/pages/employees/employee-queries';
import { expensesApi } from '@/shared/api/pnl-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { formatDate, formatMoney } from '@/shared/lib/format';

const PAGE_SIZE = 20;

function FileButton({ e }: { e: ExpenseView }) {
  const m = useMessages();
  const dl = useMutation({
    mutationFn: () => expensesApi.file(e.id),
    onSuccess: ({ blob, fileName }) => saveBlob(blob, e.fileName ?? fileName),
    onError: (err) => toast.error(actionErrorMessage(err, m.exp.downloadFailed, m)),
  });
  if (!e.hasFile) return <span className="text-muted-foreground">{m.exp.noFile}</span>;
  const name = e.fileName ?? m.exp.cols.file;
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="max-w-48"
      aria-label={m.exp.downloadFile(name)}
      disabled={dl.isPending}
      onClick={() => dl.mutate()}
    >
      <Download aria-hidden />
      <span className="truncate">{name}</span>
    </Button>
  );
}

export function ExpensesPage() {
  const m = useMessages();
  const t = m.exp;
  const { can } = useAuth();
  const scope = useOrganizationScope(PERMISSIONS.EXPENSES_READ);
  const branchesQ = useBranchOptions(PERMISSIONS.EXPENSES_READ);
  const [params, setParams] = useSearchParams();
  const period = isMonth(params.get('period')) ? params.get('period')! : '';
  const categoryId = params.get('category') ?? '';
  const branchParam = params.get('branch') ?? '';
  const scopeParam = params.get('scope') === 'NETWORK_WIDE' ? 'NETWORK_WIDE' : 'ALL';
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [allocOpen, setAllocOpen] = useState(false);
  const [reversing, setReversing] = useState<ExpenseView | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const branchOptions = useMemo(
    () =>
      (branchesQ.data ?? [])
        .filter((b) => !scope.organizationId || b.organization.id === scope.organizationId)
        .map((b) => ({ value: b.id, label: b.name })),
    [branchesQ.data, scope.organizationId],
  );
  const branch = branchOptions.some((b) => b.value === branchParam) ? branchParam : '';
  const categories = useQuery({
    queryKey: ['expenses', 'categories', scope.organizationParam, true],
    queryFn: () => expensesApi.categories(scope.organizationParam, true),
    enabled: scope.organizationId !== '',
  });

  function patch(next: Record<string, string | undefined>) {
    setPage(1);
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
    ...(branch && scopeParam === 'ALL' ? { branchId: branch } : {}),
    scope: scopeParam,
    ...(categoryId ? { categoryId } : {}),
    ...(period ? { period: `${period}-01` } : {}),
    page,
    pageSize: PAGE_SIZE,
  } as const;
  const ready = !scope.isLoading && !scope.error && scope.organizationId !== '';
  const list = useQuery({
    queryKey: ['expenses', 'list', query],
    queryFn: () => expensesApi.list(query),
    enabled: ready,
    placeholderData: keepPreviousData,
  });

  const canManage = can(PERMISSIONS.EXPENSES_MANAGE);
  const actions = (
    <>
      {canManage ? (
        <Button type="button" onClick={() => setCreateOpen(true)}>
          <Plus aria-hidden />
          {t.actions.add}
        </Button>
      ) : null}
      {can(PERMISSIONS.EXPENSE_CATEGORIES_MANAGE) ? (
        <Button type="button" variant="outline" onClick={() => setCatOpen(true)}>
          <ListTree aria-hidden />
          {t.actions.categories}
        </Button>
      ) : null}
      {can(PERMISSIONS.PNL_SETTINGS_MANAGE) ? (
        <Button type="button" variant="outline" onClick={() => setAllocOpen(true)}>
          <SlidersHorizontal aria-hidden />
          {t.actions.allocation}
        </Button>
      ) : null}
      {can(PERMISSIONS.PNL_READ) ? (
        <Button asChild variant="outline">
          <Link to="/pnl">
            <TrendingUp aria-hidden />
            {t.actions.pnl}
          </Link>
        </Button>
      ) : null}
    </>
  );

  let body;
  if (scope.isLoading || (ready && list.isLoading)) body = <LoadingSkeleton variant="table" />;
  else if (scope.error)
    body = (
      <ErrorState error={scope.error} title={t.loadError} onRetry={() => void scope.refetch()} />
    );
  else if (!ready) body = <EmptyState title={m.pnl.noOrganization} />;
  else if (list.isError)
    body = (
      <ErrorState title={t.loadError} error={list.error} onRetry={() => void list.refetch()} />
    );
  else if (list.data && list.data.items.length === 0)
    body = <EmptyState title={t.empty} description={t.emptyText} />;
  else if (list.data) {
    const data = list.data;
    body = (
      <div className="space-y-3">
        <div className="surface overflow-x-auto" role="region" aria-label={t.caption} tabIndex={0}>
          <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead>
              <tr>
                {[
                  t.cols.date,
                  t.cols.period,
                  t.cols.category,
                  t.cols.branch,
                  t.cols.amount,
                  t.cols.basis,
                  t.cols.file,
                  t.cols.author,
                  t.cols.actions,
                ].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className={`bg-muted px-3 py-2 font-medium whitespace-nowrap ${h === t.cols.amount ? 'text-right' : 'text-left'}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((e) => {
                const isStorno = e.reversesId !== null;
                const canReverse = canManage && !isStorno && e.reversedById === null;
                return (
                  <tr
                    key={e.id}
                    className={isStorno || e.reversedById ? 'text-muted-foreground' : ''}
                  >
                    <td className="border-t px-3 py-2 whitespace-nowrap">
                      {formatDate(e.expenseDate)}
                    </td>
                    <td className="border-t px-3 py-2 whitespace-nowrap">
                      {`${e.period.slice(5, 7)}.${e.period.slice(0, 4)}`}
                    </td>
                    <td className="border-t px-3 py-2">
                      {e.category.name}
                      {e.isPayroll ? <span className="block text-xs">{t.payroll}</span> : null}
                    </td>
                    <td className="border-t px-3 py-2">{e.branchName ?? t.networkWide}</td>
                    <td
                      className={`border-t px-3 py-2 text-right tabular-nums whitespace-nowrap ${e.amount.startsWith('-') ? 'text-rose-600' : ''}`}
                    >
                      {formatMoney(e.amount)}
                      {isStorno ? (
                        <StatusBadge label={t.storno} tone="warning" className="ml-2" />
                      ) : e.reversedById ? (
                        <StatusBadge label={t.stornoed} tone="neutral" className="ml-2" />
                      ) : null}
                    </td>
                    <td className="max-w-xs border-t px-3 py-2">{e.basis}</td>
                    <td className="border-t px-3 py-2">
                      <FileButton e={e} />
                    </td>
                    <td className="border-t px-3 py-2">{e.author?.fullName ?? '—'}</td>
                    <td className="border-t px-3 py-2">
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t.detailsOpen(
                            `${formatDate(e.expenseDate)} ${e.category.name}`,
                          )}
                          onClick={() => setDetailId(e.id)}
                        >
                          <History aria-hidden />
                          {t.details}
                        </Button>
                        {canReverse ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={t.actions.reverseFor(
                              `${formatDate(e.expenseDate)} ${e.category.name}`,
                            )}
                            onClick={() => setReversing(e)}
                          >
                            {t.actions.reverse}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-sm">
          {t.total}: <span className="font-semibold tabular-nums">{formatMoney(data.total)}</span>
        </p>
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

  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.description} actions={actions} />
      <form
        className="flex flex-wrap items-end gap-3"
        aria-label={t.filters.label}
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="space-y-1.5">
          <Label htmlFor="exp-period">{t.filters.period}</Label>
          <MonthField
            size="lg"
            id="exp-period"
            label={t.filters.period}
            allowEmpty
            value={period}
            onChange={(v) => patch({ period: isMonth(v) ? v : undefined })}
          />
        </div>
        <OrganizationSelect
          scope={scope}
          onChange={() => patch({ branch: undefined, category: undefined })}
        />
        <FilterSelect
          label={t.filters.category}
          value={categoryId || ALL}
          onChange={(v) => patch({ category: v === ALL ? undefined : v })}
          options={[
            { value: ALL, label: t.filters.allCategories },
            ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <FilterSelect
          label={t.filters.scope}
          value={scopeParam}
          onChange={(v) => patch({ scope: v === 'NETWORK_WIDE' ? v : undefined })}
          options={[
            { value: 'ALL', label: t.filters.scopeAll },
            { value: 'NETWORK_WIDE', label: t.filters.scopeNetwork },
          ]}
        />
        {scopeParam === 'ALL' ? (
          <FilterSelect
            label={t.filters.branch}
            value={branch || ALL}
            onChange={(v) => patch({ branch: v === ALL ? undefined : v })}
            options={[{ value: ALL, label: t.filters.allBranches }, ...branchOptions]}
          />
        ) : null}
        {period || categoryId || branch || scopeParam !== 'ALL' ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              patch({ period: undefined, category: undefined, branch: undefined, scope: undefined })
            }
          >
            {t.filters.reset}
          </Button>
        ) : null}
      </form>
      {body}
      <ExpenseCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        organizationId={scope.organizationParam}
        {...(branch ? { defaultBranchId: branch } : {})}
      />
      <ExpenseReverseDialog expense={reversing} onClose={() => setReversing(null)} />
      <ExpenseDetailSheet id={detailId} onChange={setDetailId} />
      {catOpen ? (
        <ExpenseCategoriesDialog
          open
          onOpenChange={setCatOpen}
          organizationId={scope.organizationParam}
        />
      ) : null}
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
