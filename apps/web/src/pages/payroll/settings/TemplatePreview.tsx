import { KPI_CODES, KPI_LABELS, type KpiCode, type MotivationTemplateView } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/common/StatusBadge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { payrollApi } from '@/shared/api/payroll-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { DecimalField, MonthField, ServerError } from './payroll-ui';
import { currentMonth, formatPercentStr } from './payroll-format';
import { decimalError, integerError, MONTH_RE, normalizeDecimal } from './payroll-validation';

/**
 * Предварительный расчёт по введённым значениям (ТЗ 2.3.15). Все суммы считает сервер;
 * клиент показывает строки из ответа и не выполняет арифметику с деньгами.
 */
export function TemplatePreview({ template }: { template: MotivationTemplateView }) {
  const m = useMessages().pay;
  const p = m.templates.preview;
  const [month, setMonth] = useState(currentMonth());
  const [facts, setFacts] = useState<Partial<Record<KpiCode, string>>>({});
  const [payments, setPayments] = useState('');
  const [refunds, setRefunds] = useState('');
  const [vouchers, setVouchers] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const invalid =
    !MONTH_RE.test(month) ||
    KPI_CODES.some((k) => decimalError(facts[k] ?? '', 'plan', m.validation)) ||
    Boolean(decimalError(payments, 'money', m.validation)) ||
    Boolean(decimalError(refunds, 'money', m.validation)) ||
    Boolean(integerError(vouchers, m.validation));

  const mutation = useMutation({
    mutationFn: () =>
      payrollApi.preview({
        templateId: template.id,
        organizationId: template.organizationId,
        month,
        kpiFacts: Object.fromEntries(
          KPI_CODES.filter((k) => (facts[k] ?? '').trim() !== '').map((k) => [
            k,
            { fact: normalizeDecimal(facts[k] ?? '') },
          ]),
        ),
        ...(payments.trim() ? { mainServicePayments: normalizeDecimal(payments) } : {}),
        ...(refunds.trim() ? { refunds: normalizeDecimal(refunds) } : {}),
        ...(vouchers.trim() ? { voucherChildren: Number(vouchers) } : {}),
      }),
  });
  const r = mutation.data;
  const bump = (patch: () => void) => {
    patch();
    mutation.reset();
  };
  return (
    <section aria-labelledby="preview-title" className="space-y-3 rounded-xl border p-4">
      <div>
        <h3 id="preview-title" className="text-sm font-semibold">
          {p.title}
        </h3>
        <p className="text-xs text-muted-foreground">{p.hint}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <MonthField
          label={p.month}
          value={month}
          onChange={(x) => bump(() => setMonth(x))}
          error={submitted && !MONTH_RE.test(month) ? m.validation.month : undefined}
        />
        <DecimalField
          label={p.mainServicePayments}
          value={payments}
          onChange={(x) => bump(() => setPayments(x))}
          kind="money"
        />
        <DecimalField
          label={p.refunds}
          value={refunds}
          onChange={(x) => bump(() => setRefunds(x))}
          kind="money"
        />
        <FormField
          label={p.voucherChildren}
          error={integerError(vouchers, m.validation) ?? undefined}
        >
          <Input
            inputMode="numeric"
            autoComplete="off"
            value={vouchers}
            onChange={(e) => bump(() => setVouchers(e.target.value))}
          />
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {KPI_CODES.map((k) => (
          <DecimalField
            key={k}
            label={p.fact(KPI_LABELS[k])}
            value={facts[k] ?? ''}
            onChange={(x) => bump(() => setFacts((f) => ({ ...f, [k]: x })))}
            kind="plan"
          />
        ))}
      </div>
      <Button
        onClick={() => {
          setSubmitted(true);
          if (!invalid) mutation.mutate();
        }}
        disabled={mutation.isPending}
      >
        {mutation.isPending ? p.running : p.run}
      </Button>
      {mutation.isError ? <ServerError error={mutation.error} /> : null}
      {r ? (
        <div className="space-y-3" data-testid="preview-result" aria-live="polite">
          <h4 className="text-sm font-semibold">{p.resultTitle}</h4>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead>{p.columns.kpi}</TableHead>
                  <TableHead>{p.columns.status}</TableHead>
                  <TableHead className="text-right">{p.columns.plan}</TableHead>
                  <TableHead className="text-right">{p.columns.fact}</TableHead>
                  <TableHead className="text-right">{p.columns.weight}</TableHead>
                  <TableHead className="text-right">{p.columns.fund}</TableHead>
                  <TableHead className="text-right">{p.columns.achievement}</TableHead>
                  <TableHead className="text-right">{p.columns.bonus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.kpi.map((row) => (
                  <TableRow key={row.kpi} data-testid={`preview-kpi-${row.kpi}`}>
                    <TableCell className="font-medium">{KPI_LABELS[row.kpi]}</TableCell>
                    <TableCell>{p.statuses[row.status] ?? row.status}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.plan}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.fact}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.weightPercent}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.fund)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.achievement ?? '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.bonus)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="preview-totals">
            <Line label={p.salary} value={formatMoney(r.salary)} />
            <Line label={p.kpiBonusTotal} value={formatMoney(r.kpiBonusTotal)} />
            <Line
              label={`${p.percentBonus} (${formatPercentStr(r.percentBonus.rate)}, ${p.percentBase} ${formatMoney(r.percentBonus.base)})`}
              value={formatMoney(r.percentBonus.bonus)}
            />
            <Line
              label={`${p.voucherBonus} (${formatMoney(r.voucherBonus.perChild)} × ${r.voucherBonus.children})`}
              value={formatMoney(r.voucherBonus.bonus)}
              badge={<StatusBadge label={p.voucherNote} tone="warning" />}
            />
            <Line label={p.subtotal} value={formatMoney(r.subtotal)} strong />
          </dl>
          {r.notes.length ? (
            <div className="text-xs text-muted-foreground">
              <p className="font-medium">{p.notes}</p>
              <ul className="list-disc pl-4">
                {r.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Line({
  label,
  value,
  strong,
  badge,
}: {
  label: string;
  value: string;
  strong?: boolean;
  badge?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b py-1">
      <dt className="min-w-0 text-muted-foreground">
        {label} {badge}
      </dt>
      <dd className={strong ? 'font-semibold tabular-nums' : 'tabular-nums'}>{value}</dd>
    </div>
  );
}
