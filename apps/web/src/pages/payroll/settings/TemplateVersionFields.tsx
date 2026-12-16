import { KPI_LABELS } from '@izumrud/shared';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormField } from '@/components/common/FormField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { DecimalField, MonthField } from './payroll-ui';
import type { DraftErrors, VersionDraft } from './template-draft';
import { sumEnabledWeights } from './payroll-validation';

/** Поля версии шаблона мотивации (ТЗ 2.3.13): оклад, время, 5 KPI, премии. Сервер проверяет повторно. */
export function TemplateVersionFields({
  draft,
  onChange,
  errors,
  submitted,
  hint,
}: {
  draft: VersionDraft;
  onChange: (next: VersionDraft) => void;
  errors: DraftErrors;
  submitted: boolean;
  hint?: string;
}) {
  const t = useMessages().pay.templates.version;
  const v = useMessages().pay.validation;
  const sum = sumEnabledWeights(draft.kpi);
  const set = <K extends keyof VersionDraft>(key: K, value: VersionDraft[K]) =>
    onChange({ ...draft, [key]: value });
  const setKpi = (index: number, patch: Partial<VersionDraft['kpi'][number]>) =>
    set(
      'kpi',
      draft.kpi.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  const m = useMessages().pay.common;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <MonthField
          label={m.validFrom}
          value={draft.validFrom}
          onChange={(x) => set('validFrom', x)}
          error={submitted ? errors.validFrom : undefined}
        />
        <DecimalField
          label={t.baseSalary}
          value={draft.baseSalary}
          onChange={(x) => set('baseSalary', x)}
          kind="money"
        />
        <DecimalField
          label={t.plannedHours}
          value={draft.plannedWorkHours}
          onChange={(x) => set('plannedWorkHours', x)}
          kind="hours"
        />
        <DecimalField
          label={t.percentBonus}
          value={draft.percentBonusRate}
          onChange={(x) => set('percentBonusRate', x)}
          kind="percent"
        />
        <div className="sm:col-span-2">
          <DecimalField
            label={t.voucherBonus}
            value={draft.voucherChildBonus}
            onChange={(x) => set('voucherChildBonus', x)}
            kind="money"
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge label={t.voucherNotApproved} tone="warning" />
                <span>{t.voucherHint}</span>
              </span>
            }
          />
        </div>
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t.kpiTitle}</legend>
        <div className="space-y-2">
          {draft.kpi.map((row, i) => {
            const rowErr = errors.kpi[row.kpi] ?? {};
            return (
              <div
                key={row.kpi}
                data-testid={`kpi-row-${row.kpi}`}
                className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))]"
              >
                <label className="flex items-center gap-2 text-sm font-medium sm:self-end sm:pb-1.5">
                  <Checkbox
                    checked={row.enabled}
                    onCheckedChange={(c) => setKpi(i, { enabled: c === true })}
                    aria-label={`${KPI_LABELS[row.kpi]}: ${t.kpiEnabled}`}
                  />
                  <span>{KPI_LABELS[row.kpi]}</span>
                </label>
                <KpiNumber
                  label={`${KPI_LABELS[row.kpi]}: ${t.kpiPlan}`}
                  visibleLabel={t.kpiPlan}
                  value={row.plan}
                  error={rowErr.plan}
                  onChange={(x) => setKpi(i, { plan: x })}
                />
                <KpiNumber
                  label={`${KPI_LABELS[row.kpi]}: ${t.kpiWeight}`}
                  visibleLabel={t.kpiWeight}
                  value={row.weightPercent}
                  error={rowErr.weightPercent}
                  onChange={(x) => setKpi(i, { weightPercent: x })}
                />
                <KpiNumber
                  label={`${KPI_LABELS[row.kpi]}: ${t.kpiFund}`}
                  visibleLabel={t.kpiFund}
                  value={row.fund}
                  error={rowErr.fund}
                  onChange={(x) => setKpi(i, { fund: x })}
                />
              </div>
            );
          })}
        </div>
        <p
          data-testid="weights-total"
          role="status"
          className={sum.ok ? 'text-sm text-emerald-700' : 'text-sm font-medium text-destructive'}
        >
          {`${t.weightsTotal}: ${sum.total} %`}
          {sum.ok ? ` — ${t.weightsOk}` : ''}
        </p>
        {!sum.ok ? (
          <p role="alert" className="text-sm text-destructive" data-testid="weights-error">
            {v.weightsSum(sum.total)}
          </p>
        ) : null}
      </fieldset>

      <FormField label={m.reason}>
        <Textarea
          rows={2}
          maxLength={500}
          value={draft.reason}
          onChange={(e) => set('reason', e.target.value)}
        />
      </FormField>
    </div>
  );
}

function KpiNumber({
  label,
  visibleLabel,
  value,
  error,
  onChange,
}: {
  label: string;
  visibleLabel: string;
  value: string;
  error?: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1">
      <span aria-hidden className="block text-xs text-muted-foreground">
        {visibleLabel}
      </span>
      <Input
        aria-label={label}
        aria-invalid={error ? true : undefined}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
