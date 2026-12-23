import { MonthField as CommonMonthField } from '@/components/common/MonthField';
import {
  KPI_CODES,
  KPI_LABELS,
  PAY_TYPES,
  PAY_TYPE_LABELS,
  type KpiCode,
  type KpiOverrideView,
  type PayTermListItem,
  type PayTermView,
  type PayType,
  type SalaryForTaxMode,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { FieldSelect } from '@/pages/employees/FieldSelect';
import { employeesApi } from '@/shared/api/employees-api';
import { payrollApi, type CreatePayTermInput } from '@/shared/api/payroll-api';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { DecimalField, MonthField, ReadOnlyNotice, ServerError } from './payroll-ui';
import {
  currentMonth,
  formatMonthLabel,
  formatPercentStr,
  usePayrollRights,
} from './payroll-format';
import { decimalError, MONTH_RE, normalizeDecimal } from './payroll-validation';
import { monthOf, nextMonth } from './template-draft';

const ALL = '__all__';
const PAGE_SIZES = [20, 50, 100];

/** Условия оплаты сотрудников (ТЗ 2.3.12): список с фильтрами, история и новая версия условий. */
export function PayTermsPanel({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const t = m.payTerms;
  const { canManage } = usePayrollRights();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    if (!('ppage' in patch)) next.delete('ppage');
    setParams(next, { replace: true });
  };
  const page = Math.max(1, Number(params.get('ppage') ?? 1) || 1);
  const size = Number(params.get('psize'));
  const pageSize = PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0]!;
  const payTypeParam = get('payType');
  const payType = (PAY_TYPES as readonly string[]).includes(payTypeParam)
    ? (payTypeParam as PayType)
    : undefined;
  const monthParam = get('pmonth');
  const month = MONTH_RE.test(monthParam) ? monthParam : currentMonth();
  const query = {
    organizationId,
    search: get('q') || undefined,
    departmentId: get('dept') || undefined,
    positionId: get('pos') || undefined,
    payType,
    status: get('estatus') || undefined,
    month,
  };
  const list = useQuery({
    queryKey: ['payroll', 'pay-terms', query, page, pageSize],
    queryFn: () => payrollApi.payTerms({ ...query, page, pageSize }),
    placeholderData: keepPreviousData,
  });
  const departments = useQuery({
    queryKey: ['departments', 'all'],
    queryFn: () => employeesApi.departments(),
  });
  const positions = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => employeesApi.positions(),
  });
  const [historyFor, setHistoryFor] = useState<PayTermListItem | null>(null);
  const [formFor, setFormFor] = useState<PayTermListItem | null>(null);
  const templates = useQuery({
    queryKey: ['payroll', 'templates', organizationId, false],
    queryFn: () => payrollApi.templates(organizationId, false),
  });

  const columns = useMemo<DataTableColumn<PayTermListItem>[]>(
    () => [
      {
        id: 'employee',
        header: t.columns.employee,
        cell: ({ row }) => (
          <div className="min-w-40">
            <button
              type="button"
              className="break-words text-left font-medium text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`${t.open}: ${row.original.fullName}`}
              onClick={() => setHistoryFor(row.original)}
            >
              {row.original.fullName}
            </button>
            <div className="text-xs text-muted-foreground">№ {row.original.personnelNumber}</div>
          </div>
        ),
      },
      {
        id: 'position',
        header: t.columns.position,
        cell: ({ row }) => row.original.positionName ?? '—',
      },
      {
        id: 'department',
        header: t.columns.department,
        cell: ({ row }) => row.original.departmentName ?? '—',
      },
      {
        id: 'payType',
        header: t.columns.payType,
        cell: ({ row }) =>
          row.original.current ? (
            <StatusBadge label={PAY_TYPE_LABELS[row.original.current.payType]} tone="info" />
          ) : (
            <span className="text-muted-foreground">{t.noTerms}</span>
          ),
      },
      {
        id: 'salary',
        header: t.columns.salary,
        cell: ({ row }) => (
          <span className="tabular-nums">{formatMoney(row.original.current?.baseSalary)}</span>
        ),
      },
      {
        id: 'from',
        header: t.columns.from,
        cell: ({ row }) => formatMonthLabel(row.original.current?.validFrom),
      },
      {
        id: 'actions',
        header: t.columns.actions,
        cell: ({ row }) =>
          canManage ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={`${t.newVersion}: ${row.original.fullName}`}
              onClick={() => setFormFor(row.original)}
            >
              {t.newVersion}
            </Button>
          ) : null,
      },
    ],
    [t, canManage],
  );
  const orgDepartments = (departments.data ?? []).filter(
    (d) => d.organizationId === organizationId,
  );
  const orgPositions = (positions.data ?? []).filter((p) => p.organizationId === organizationId);
  const hasFilters = Boolean(
    query.search || query.departmentId || query.positionId || payType || query.status || monthParam,
  );
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t.hint}</p>
      {!canManage ? <ReadOnlyNotice /> : null}
      <FilterBar
        hasActiveFilters={hasFilters}
        onReset={() => setParams(new URLSearchParams({ section: 'payTerms' }), { replace: true })}
      >
        <SearchInput
          value={get('q')}
          onChange={(v) => set({ q: v })}
          label={t.searchLabel}
          placeholder={t.searchLabel}
        />
        <FilterSelect
          label={t.filters.payType}
          value={payType ?? ALL}
          onChange={(v) => set({ payType: v })}
          options={[
            { value: ALL, label: t.filters.allTypes },
            ...PAY_TYPES.map((p) => ({ value: p, label: PAY_TYPE_LABELS[p] })),
          ]}
        />
        <FilterSelect
          label={t.filters.department}
          value={query.departmentId ?? ALL}
          onChange={(v) => set({ dept: v })}
          options={[
            { value: ALL, label: t.filters.allDepartments },
            ...orgDepartments.map((d) => ({ value: d.id, label: d.name })),
          ]}
        />
        <FilterSelect
          label={t.filters.position}
          value={query.positionId ?? ALL}
          onChange={(v) => set({ pos: v })}
          options={[
            { value: ALL, label: t.filters.allPositions },
            ...orgPositions.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
        <FilterSelect
          label={t.filters.status}
          value={query.status ?? ALL}
          onChange={(v) => set({ estatus: v })}
          options={[
            { value: ALL, label: t.filters.allStatuses },
            ...Object.entries(t.employeeStatuses).map(([value, label]) => ({ value, label })),
          ]}
        />
        <div className="space-y-1.5">
          <label htmlFor="pt-month" className="text-xs font-medium text-muted-foreground">
            {t.filters.month}
          </label>
          <CommonMonthField
            size="lg"
            id="pt-month"
            label={t.filters.month}
            value={month}
            onChange={(v) => v && set({ pmonth: v })}
          />
        </div>
      </FilterBar>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.employeeId}
        isLoading={list.isPending}
        error={list.isError ? (list.error as Error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyText}
        caption={t.title}
      />
      {list.data && list.data.meta.total > 0 ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={list.data.meta.total}
          entityLabel={t.entity}
          pageSizeOptions={PAGE_SIZES}
          onPageChange={(p) => set({ ppage: String(p) })}
          onPageSizeChange={(n) => set({ psize: String(n) })}
        />
      ) : null}
      <Sheet open={Boolean(historyFor)} onOpenChange={(o) => !o && setHistoryFor(null)}>
        <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-2xl">
          {historyFor ? (
            <PayTermHistory
              item={historyFor}
              canManage={canManage}
              onNew={() => setFormFor(historyFor)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
      {formFor ? (
        <PayTermDialog
          item={formFor}
          templates={templates.data ?? []}
          onOpenChange={(o) => !o && setFormFor(null)}
        />
      ) : null}
    </div>
  );
}

function PayTermHistory({
  item,
  canManage,
  onNew,
}: {
  item: PayTermListItem;
  canManage: boolean;
  onNew: () => void;
}) {
  const m = useMessages().pay;
  const t = m.payTerms;
  const history = useQuery({
    queryKey: ['payroll', 'pay-term-history', item.employeeId],
    queryFn: () => payrollApi.payTermHistory(item.employeeId),
  });
  return (
    <div className="space-y-4 px-4 pb-6">
      <SheetHeader className="p-0">
        <SheetTitle>{t.historyTitle}</SheetTitle>
        <SheetDescription>
          {item.fullName} · № {item.personnelNumber}
        </SheetDescription>
      </SheetHeader>
      {canManage ? <Button onClick={onNew}>{t.newVersion}</Button> : null}
      {history.isPending ? (
        <LoadingSkeleton variant="table" />
      ) : history.isError ? (
        <ServerError error={history.error} />
      ) : history.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.historyEmpty}</p>
      ) : (
        <ol className="space-y-2" data-testid="pay-term-history">
          {history.data.map((h, i) => (
            <li key={h.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={PAY_TYPE_LABELS[h.payType]} tone="info" />
                <span>
                  {formatMonthLabel(h.validFrom)}
                  {h.validTo ? ` — ${formatMonthLabel(h.validTo)}` : ` — ${m.common.openEnded}`}
                </span>
                {i === 0 ? <StatusBadge label={t.historyCurrent} tone="success" /> : null}
              </div>
              <PayTermDetails term={h} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function PayTermDetails({ term }: { term: PayTermView }) {
  const m = useMessages().pay;
  const f = m.payTerms.form;
  return (
    <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
      <Pair label={m.employeeTab.salary} value={formatMoney(term.baseSalary)} />
      <Pair
        label={m.employeeTab.salaryForTax}
        value={
          term.salaryForTaxMode === 'NONE'
            ? f.salaryForTaxNone
            : term.salaryForTaxMode === 'FIXED'
              ? formatMoney(term.salaryForTaxValue)
              : formatPercentStr(term.salaryForTaxValue)
        }
      />
      {term.plannedWorkHours ? <Pair label={f.plannedHours} value={term.plannedWorkHours} /> : null}
      {term.percentBonusRate ? (
        <Pair label={f.percentBonus} value={formatPercentStr(term.percentBonusRate)} />
      ) : null}
      {term.reason ? <Pair label={m.common.reason} value={term.reason} /> : null}
    </dl>
  );
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 border-b py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

type OverrideDraft = {
  on: boolean;
  enabled: '' | 'yes' | 'no';
  plan: string;
  weightPercent: string;
  fund: string;
};
const emptyOverride = (): OverrideDraft => ({
  on: false,
  enabled: '',
  plan: '',
  weightPercent: '',
  fund: '',
});

/** Новая версия условий оплаты; налоговая база («оклад к вычету») только хранится (Q-PAY-05/06). */
function PayTermDialog({
  item,
  templates,
  onOpenChange,
}: {
  item: PayTermListItem;
  templates: { id: string; name: string }[];
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().pay;
  const f = m.payTerms.form;
  const v = m.validation;
  const queryClient = useQueryClient();
  const cur = item.current;
  const [payType, setPayType] = useState<PayType>(cur?.payType ?? 'FIXED');
  const [validFrom, setValidFrom] = useState(
    cur ? nextMonth(monthOf(cur.validFrom)) : currentMonth(),
  );
  const [baseSalary, setBaseSalary] = useState(cur?.baseSalary ?? '');
  const [templateId, setTemplateId] = useState(cur?.motivationTemplateId ?? '');
  const [hours, setHours] = useState(cur?.plannedWorkHours ?? '');
  const [bonus, setBonus] = useState(cur?.percentBonusRate ?? '');
  const [voucher, setVoucher] = useState(cur?.voucherChildBonus ?? '');
  const [taxMode, setTaxMode] = useState<SalaryForTaxMode>(cur?.salaryForTaxMode ?? 'NONE');
  const [taxValue, setTaxValue] = useState(cur?.salaryForTaxValue ?? '');
  const [reason, setReason] = useState('');
  const [overrides, setOverrides] = useState<Record<KpiCode, OverrideDraft>>(() => {
    const o = {} as Record<KpiCode, OverrideDraft>;
    for (const k of KPI_CODES) {
      const src: KpiOverrideView | undefined = cur?.kpiOverrides?.[k];
      o[k] = src
        ? {
            on: true,
            enabled: src.enabled === undefined ? '' : src.enabled ? 'yes' : 'no',
            plan: src.plan ?? '',
            weightPercent: src.weightPercent ?? '',
            fund: src.fund ?? '',
          }
        : emptyOverride();
    }
    return o;
  });
  const [submitted, setSubmitted] = useState(false);
  const piece = payType === 'PIECE_KPI';
  const errs: string[] = [];
  const baseReq = payType === 'FIXED';
  if (!MONTH_RE.test(validFrom)) errs.push(v.month);
  if (decimalError(baseSalary, 'money', v, baseReq)) errs.push('baseSalary');
  if (piece && !templateId) errs.push('template');
  if (piece) {
    if (decimalError(hours, 'hours', v)) errs.push('hours');
    if (decimalError(bonus, 'percent', v)) errs.push('bonus');
    if (decimalError(voucher, 'money', v)) errs.push('voucher');
    for (const k of KPI_CODES) {
      const o = overrides[k];
      if (
        o.on &&
        (decimalError(o.plan, 'plan', v) ||
          decimalError(o.weightPercent, 'weight', v) ||
          decimalError(o.fund, 'money', v))
      )
        errs.push(`kpi-${k}`);
    }
  }
  if (taxMode === 'FIXED' && decimalError(taxValue, 'money', v, true)) errs.push('taxValue');
  if (taxMode === 'PERCENT' && decimalError(taxValue, 'percent', v, true)) errs.push('taxValue');

  const mutation = useMutation({
    mutationFn: () => {
      const body: CreatePayTermInput = { payType, validFrom };
      if (baseSalary.trim() && payType !== 'PERCENT_OF_PAYMENTS')
        body.baseSalary = normalizeDecimal(baseSalary);
      body.salaryForTaxMode = taxMode;
      if (taxMode !== 'NONE') body.salaryForTaxValue = normalizeDecimal(taxValue);
      if (piece) {
        body.motivationTemplateId = templateId;
        if (hours.trim()) body.plannedWorkHours = normalizeDecimal(hours);
        if (bonus.trim()) body.percentBonusRate = normalizeDecimal(bonus);
        if (voucher.trim()) body.voucherChildBonus = normalizeDecimal(voucher);
        const ko: Partial<Record<KpiCode, KpiOverrideView>> = {};
        for (const k of KPI_CODES) {
          const o = overrides[k];
          if (!o.on) continue;
          const x: KpiOverrideView = {};
          if (o.enabled) x.enabled = o.enabled === 'yes';
          if (o.plan.trim()) x.plan = normalizeDecimal(o.plan);
          if (o.weightPercent.trim()) x.weightPercent = normalizeDecimal(o.weightPercent);
          if (o.fund.trim()) x.fund = normalizeDecimal(o.fund);
          if (Object.keys(x).length) ko[k] = x;
        }
        if (Object.keys(ko).length) body.kpiOverrides = ko;
      }
      if (reason.trim()) body.reason = reason.trim();
      return payrollApi.createPayTerm(item.employeeId, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll'] });
      void queryClient.invalidateQueries({ queryKey: ['employee-pay-terms'] });
      toast.success(m.common.saved);
      onOpenChange(false);
    },
  });
  const setOv = (k: KpiCode, patch: Partial<OverrideDraft>) =>
    setOverrides((o) => ({ ...o, [k]: { ...o[k], ...patch } }));
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{f.title}</DialogTitle>
          <DialogDescription>{item.fullName}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={f.payType} required>
              <FieldSelect
                value={payType}
                onChange={(x) => setPayType(x as PayType)}
                options={PAY_TYPES.map((p) => ({ value: p, label: PAY_TYPE_LABELS[p] }))}
              />
            </FormField>
            <MonthField
              label={m.common.validFrom}
              value={validFrom}
              onChange={setValidFrom}
              error={submitted && !MONTH_RE.test(validFrom) ? v.month : undefined}
            />
            {payType !== 'PERCENT_OF_PAYMENTS' ? (
              <DecimalField
                label={piece ? f.baseSalaryOverride : f.baseSalary}
                value={baseSalary}
                onChange={setBaseSalary}
                kind="money"
                required={baseReq}
                showRequired={submitted}
              />
            ) : null}
          </div>
          {payType === 'FIXED' ? (
            <p className="text-xs text-muted-foreground">{f.noteFixed}</p>
          ) : null}
          {payType === 'PERCENT_OF_PAYMENTS' ? (
            <p className="text-xs text-muted-foreground">{f.notePercent}</p>
          ) : null}
          {piece ? (
            <div className="space-y-3">
              <FormField
                label={f.template}
                required
                error={submitted && !templateId ? v.required : undefined}
                description={templates.length === 0 ? f.noTemplates : undefined}
              >
                <FieldSelect
                  value={templateId}
                  onChange={setTemplateId}
                  placeholder={f.templatePlaceholder}
                  options={templates.map((x) => ({ value: x.id, label: x.name }))}
                />
              </FormField>
              <div className="grid gap-3 sm:grid-cols-3">
                <DecimalField
                  label={f.plannedHours}
                  value={hours}
                  onChange={setHours}
                  kind="hours"
                />
                <DecimalField
                  label={f.percentBonus}
                  value={bonus}
                  onChange={setBonus}
                  kind="percent"
                />
                <DecimalField
                  label={f.voucherBonus}
                  value={voucher}
                  onChange={setVoucher}
                  kind="money"
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{f.overrides}</legend>
                <p className="text-xs text-muted-foreground">{f.overridesHint}</p>
                {KPI_CODES.map((k) => {
                  const o = overrides[k];
                  return (
                    <div key={k} className="space-y-2 rounded-lg border p-3">
                      <label className="flex items-center gap-2 text-sm font-medium">
                        <Checkbox
                          checked={o.on}
                          onCheckedChange={(c) => setOv(k, { on: c === true })}
                          aria-label={`${f.overrideKpi}: ${KPI_LABELS[k]}`}
                        />
                        {KPI_LABELS[k]}
                      </label>
                      {o.on ? (
                        <div className="grid gap-2 sm:grid-cols-4">
                          <FormField label={f.overrideEnabled}>
                            <FieldSelect
                              value={o.enabled}
                              onChange={(x) => setOv(k, { enabled: x as OverrideDraft['enabled'] })}
                              emptyLabel={f.overrideEnabledInherit}
                              options={[
                                { value: 'yes', label: m.common.yes },
                                { value: 'no', label: m.common.no },
                              ]}
                            />
                          </FormField>
                          <DecimalField
                            label={m.templates.version.kpiPlan}
                            value={o.plan}
                            onChange={(x) => setOv(k, { plan: x })}
                            kind="plan"
                          />
                          <DecimalField
                            label={m.templates.version.kpiWeight}
                            value={o.weightPercent}
                            onChange={(x) => setOv(k, { weightPercent: x })}
                            kind="weight"
                          />
                          <DecimalField
                            label={m.templates.version.kpiFund}
                            value={o.fund}
                            onChange={(x) => setOv(k, { fund: x })}
                            kind="money"
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </fieldset>
            </div>
          ) : null}
          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">{f.salaryForTax}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={f.salaryForTax}>
                <FieldSelect
                  value={taxMode}
                  onChange={(x) => {
                    setTaxMode(x as SalaryForTaxMode);
                    setTaxValue('');
                  }}
                  options={[
                    { value: 'NONE', label: f.salaryForTaxNone },
                    { value: 'FIXED', label: f.salaryForTaxFixed },
                    { value: 'PERCENT', label: f.salaryForTaxPercent },
                  ]}
                />
              </FormField>
              {taxMode !== 'NONE' ? (
                <DecimalField
                  label={taxMode === 'FIXED' ? f.salaryForTaxFixed : f.salaryForTaxPercent}
                  value={taxValue}
                  onChange={setTaxValue}
                  kind={taxMode === 'FIXED' ? 'money' : 'percent'}
                  required
                  showRequired={submitted}
                />
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{f.salaryForTaxNote}</p>
          </fieldset>
          <FormField label={m.common.reason}>
            <Textarea
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          {submitted && errs.length > 0 ? (
            <p role="alert" className="text-sm text-destructive">
              {m.common.checkFields}
            </p>
          ) : null}
          {mutation.isError ? <ServerError error={mutation.error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={mutation.isPending}
            onClick={() => {
              setSubmitted(true);
              if (errs.length === 0) mutation.mutate();
            }}
          >
            {mutation.isPending ? m.common.saving : f.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
