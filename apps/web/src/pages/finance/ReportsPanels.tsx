import { MonthField } from '@/components/common/MonthField';
import {
  FINANCE_REPORTS,
  FINANCE_REPORT_LABELS,
  PERMISSIONS,
  type FinanceReportKind,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { FilterSelect } from '@/components/common/FilterSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
import {
  monthLabel,
  useFinanceBranches,
  useFinanceMessages,
} from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FinanceSalesSettings } from './FinanceSalesSettings';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { saveBlob, todayInAlmaty } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';

/** Финансовые отчёты (ТЗ 2.2.19): значения API, UI и Excel — из одного серверного расчёта. */
export function ReportsPanel({
  from,
  to,
  branchId,
}: {
  from: string;
  to: string;
  branchId?: string;
}) {
  const t = useFinanceMessages();
  const [kind, setKind] = useState<FinanceReportKind>('payment-methods');
  const [methodId, setMethodId] = useState('__all__');
  const methods = useQuery({
    queryKey: ['finance', 'methods'],
    queryFn: () => financeApi.methods(),
  });
  const q = { from, to, branchId, methodId: methodId === '__all__' ? undefined : methodId };
  const report = useQuery({
    queryKey: ['finance', 'report', kind, q],
    queryFn: () => financeApi.report(kind, q),
  });
  const r = report.data;
  return (
    <div className="space-y-3 pt-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 lg:items-end">
        <FilterSelect
          label={t.reports.kind}
          value={kind}
          onChange={(v) => setKind(v as FinanceReportKind)}
          options={FINANCE_REPORTS.map((k) => ({ value: k, label: FINANCE_REPORT_LABELS[k] }))}
          className="lg:w-full lg:max-w-none"
        />
        <FilterSelect
          label={t.common.method}
          value={methodId}
          onChange={setMethodId}
          options={[
            { value: '__all__', label: t.common.all },
            ...(methods.data ?? []).map((m) => ({ value: m.id, label: m.name })),
          ]}
          className="lg:w-full lg:max-w-none"
        />
        <Button
          variant="outline"
          onClick={async () => {
            try {
              saveBlob(await financeApi.reportExcel(kind, q), `${kind}-${from}-${to}.xlsx`);
            } catch (e) {
              toast.error(toApiError(e).message);
            }
          }}
        >
          <Download className="size-4" aria-hidden />
          {t.common.excel}
        </Button>
      </div>
      {report.error ? (
        <p className="text-sm text-destructive">{toApiError(report.error).message}</p>
      ) : null}
      {r ? (
        <section className="surface overflow-hidden" data-testid="finance-report">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
            <h3 className="font-medium">{r.title}</h3>
            <StatusBadge label={t.reports.nature(t.nature[r.nature])} tone="info" />
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {r.columns.map((c) => (
                    <TableHead key={c.key} className={c.money ? 'text-right' : ''}>
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.rows.length ? (
                  r.rows.map((row, i) => (
                    <TableRow key={i}>
                      {r.columns.map((c) => (
                        <TableCell key={c.key} className={c.money ? 'text-right' : ''}>
                          {c.money ? <Money value={row[c.key] as string} /> : (row[c.key] ?? '—')}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={r.columns.length}
                      className="text-center text-muted-foreground"
                    >
                      {t.reports.empty}
                    </TableCell>
                  </TableRow>
                )}
                <TableRow className="font-semibold">
                  {r.columns.map((c, i) => (
                    <TableCell key={c.key} className={c.money ? 'text-right' : ''}>
                      {i === 0 ? (
                        t.common.total
                      ) : c.key in r.totals ? (
                        c.money ? (
                          <Money value={r.totals[c.key] as string} />
                        ) : (
                          r.totals[c.key]
                        )
                      ) : (
                        ''
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Сверка (ТЗ 2.2.11), расчётные периоды и запуск автоначисления (ТЗ 2.2.4). */
export function ReconciliationPanel({
  from,
  to,
  branchId,
}: {
  from: string;
  to: string;
  branchId?: string;
}) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { orgs } = useFinanceBranches(PERMISSIONS.FINANCE_REPORTS_READ);
  const [orgId, setOrgId] = useState('');
  const org = orgId || orgs[0]?.id || '';
  const rec = useQuery({
    queryKey: ['finance', 'reconciliation', from, to, branchId],
    queryFn: () => financeApi.reconciliation({ from, to, branchId }),
  });
  const periods = useQuery({
    queryKey: ['finance', 'periods', org],
    queryFn: () => financeApi.periods(org),
    enabled: Boolean(org),
  });
  const settings = useQuery({
    queryKey: ['finance', 'settings', org],
    queryFn: () => financeApi.settings(org),
    enabled: Boolean(org),
  });
  const [startMonth, setStartMonth] = useState(todayInAlmaty().slice(0, 7));
  const close = useMutation({
    mutationFn: (month: string) => financeApi.closePeriod(org, month),
    onSuccess: () => {
      toast.success(t.reconciliation.closedOk);
      void qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const start = useMutation({
    mutationFn: () =>
      financeApi.setSettings({ organizationId: org, accrualStartMonth: startMonth }),
    onSuccess: () => {
      toast.success(t.reconciliation.accrualSaved);
      void qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const autoOffset = useMutation({
    mutationFn: (value: boolean) =>
      financeApi.setSettings({ organizationId: org, autoOffsetOnAccrual: value }),
    onSuccess: () => {
      toast.success(t.settings.saved);
      void qc.invalidateQueries({ queryKey: ['finance', 'settings'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const r = rec.data;
  const current = todayInAlmaty().slice(0, 7);
  return (
    <div className="grid gap-4 pt-3 lg:grid-cols-2">
      <section className="surface space-y-3 p-4" data-testid="reconciliation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">{t.reconciliation.title}</h3>
          {r ? (
            <StatusBadge
              label={r.balanced ? t.reconciliation.balanced : t.reconciliation.notBalanced}
              tone={r.balanced ? 'success' : 'danger'}
            />
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{t.reconciliation.formula}</p>
        {r ? (
          <dl className="space-y-1 text-sm">
            {[
              [t.reconciliation.opening, `${r.opening.debt} − ${r.opening.balance}`],
              [t.accounts.charged, r.flows.charged],
              [t.accounts.recalculated, r.flows.adjusted],
              [t.accounts.paid, r.flows.paid],
              [t.accounts.refunded, r.flows.refunded],
              [t.accounts.adjust, r.flows.accountAdjusted],
              [t.reconciliation.left, r.left],
              [
                `${t.accounts.debt} − ${t.accounts.balance}`,
                `${r.closing.debt} − ${r.closing.balance}`,
              ],
              [t.reconciliation.right, r.right],
              [t.reconciliation.difference, r.difference],
            ].map(([label, value = '']) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right tabular-nums">
                  {value.includes(' − ') ? value : <Money value={value} />}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div>
          <h4 className="text-sm font-medium">{t.reconciliation.issues}</h4>
          {r && r.issues.length ? (
            <ul className="mt-1 space-y-1 text-sm">
              {r.issues.map((i) => (
                <li key={i.child.id}>
                  <Link to={`/children/${i.child.id}?tab=finance`} className="hover:underline">
                    {i.child.fullName}
                  </Link>
                  : {i.issues.join('; ')}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">{t.reconciliation.noIssues}</p>
          )}
        </div>
      </section>
      <section className="surface space-y-3 p-4">
        {orgs.length > 1 ? (
          <FilterSelect
            label={t.reconciliation.organization}
            value={org}
            onChange={setOrgId}
            options={orgs.map((o) => ({ value: o.id, label: o.name }))}
          />
        ) : null}
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <h4 className="font-medium">{t.reconciliation.accrual}</h4>
          <p>
            {settings.data?.accrualStartMonth
              ? `${t.reconciliation.accrualStart}: ${monthLabel(settings.data.accrualStartMonth)}`
              : t.reconciliation.accrualNotStarted}
          </p>
          {!settings.data?.accrualStartMonth && can(PERMISSIONS.FINANCE_CHARGES_MANAGE) ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor="accrual-month">{t.reconciliation.accrualStart}</Label>
                <MonthField
                  size="lg"
                  id="accrual-month"
                  label={t.reconciliation.accrualStart}
                  value={startMonth}
                  onChange={setStartMonth}
                />
              </div>
              <Button disabled={!org || start.isPending} onClick={() => start.mutate()}>
                {t.reconciliation.accrualSet}
              </Button>
              <p className="basis-full text-xs text-muted-foreground">
                {t.reconciliation.accrualText}
              </p>
            </div>
          ) : null}
        </div>
        <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="auto-offset-setting">
          <h4 className="font-medium">{t.settings.autoOffsetTitle}</h4>
          <label className="flex items-start gap-2">
            <Checkbox
              checked={settings.data?.autoOffsetOnAccrual ?? false}
              disabled={
                !settings.data || autoOffset.isPending || !can(PERMISSIONS.FINANCE_CHARGES_MANAGE)
              }
              onCheckedChange={(v) => autoOffset.mutate(v === true)}
            />
            <span>{t.settings.autoOffsetLabel}</span>
          </label>
          <p className="text-xs text-muted-foreground">{t.settings.autoOffsetText}</p>
        </div>
        {org ? <FinanceSalesSettings organizationId={org} /> : null}
        <h4 className="font-medium">{t.reconciliation.periods}</h4>
        <ul className="divide-y text-sm">
          {(periods.data ?? []).map((p) => (
            <li key={p.month} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="inline-block first-letter:uppercase">{monthLabel(p.month)}</span>
              <span className="flex items-center gap-2">
                <StatusBadge
                  label={p.status === 'CLOSED' ? t.reconciliation.closed : t.reconciliation.open}
                  tone={p.status === 'CLOSED' ? 'neutral' : 'success'}
                />
                {p.closedAt ? (
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(p.closedAt)} · {p.closedBy?.fullName}
                  </span>
                ) : null}
                {p.status === 'OPEN' &&
                p.month < current &&
                can(PERMISSIONS.FINANCE_PERIOD_CLOSE) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={close.isPending}
                    onClick={() => close.mutate(p.month)}
                  >
                    {t.reconciliation.close}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t.reconciliation.closeText}</p>
      </section>
    </div>
  );
}
