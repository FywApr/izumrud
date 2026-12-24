import type { PayrollStatementLineView, PayType } from '@izumrud/shared';
import { KPI_LABELS, PERMISSIONS, type KpiCode } from '@izumrud/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { LineStatusBadge } from './accruals-ui';
import { SETTINGS_FOR_STATUS, basisString, groupLines, settingsHref } from './accruals-utils';

const MONEY_KEYS = new Set([
  'attributed',
  'proposedAmount',
  'referenceAmount',
  'baseSalary',
  'base',
  'payments',
  'refunds',
  'perChild',
  'enteredAmount',
  'oldValue',
  'newValue',
]);

const isSubstitution = (l: PayrollStatementLineView) =>
  l.block === 'SUBSTITUTION_EARNED' || l.block === 'SUBSTITUTION_LOST';

/** Подпись KPI по коду из основания строки; иначе — подпись сервера. */
function lineLabel(line: PayrollStatementLineView, kpiTitle: string): string {
  const code = line.basis.kpi;
  if (line.block === 'KPI_BONUS' && typeof code === 'string' && code in KPI_LABELS)
    return `${kpiTitle}: ${KPI_LABELS[code as KpiCode]}`;
  return line.label;
}

/** Строки ведомости по блокам; для KPI — план/факт/вес/фонд, для любой строки — расшифровка основания (ТЗ 2.3.17). */
export function StatementLines({
  lines,
  payType,
  own = false,
}: {
  lines: PayrollStatementLineView[];
  payType: PayType | null;
  /** Проекция OWN (собственная ведомость): состав основания по детям не показывается. */
  own?: boolean;
}) {
  const m = useMessages().pay.acc.panel;
  const groups = groupLines(lines, payType);
  if (groups.length === 0) return <p className="text-sm text-muted-foreground">{m.noLines}</p>;
  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.block} aria-label={m.blocks[g.block] ?? g.block} data-block={g.block}>
          <h4 className="mb-1 text-sm font-semibold">{m.blocks[g.block] ?? g.block}</h4>
          <ul className="divide-y rounded-xl border">
            {g.lines.map((l) => (
              <LineRow key={l.id} line={l} own={own} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function LineRow({ line, own }: { line: PayrollStatementLineView; own: boolean }) {
  const all = useMessages();
  const acc = all.pay.acc;
  const home = all.home;
  const m = acc.panel;
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const section = SETTINGS_FOR_STATUS[line.status];
  const hasBasis = Object.keys(line.basis).length > 0 || (!own && line.basisItems.length > 0);
  const isKpi = line.block === 'KPI_BONUS';
  const label = lineLabel(line, m.blocks.KPI_BONUS ?? line.label);
  return (
    <li className="space-y-1.5 p-3 text-sm" data-testid={`line-${line.lineKey}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 break-words font-medium">{label}</span>
        <span className="whitespace-nowrap">
          {line.amount === null ? (
            <span className="text-muted-foreground">{m.amountUndefined}</span>
          ) : (
            <Money value={line.amount} strong />
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {line.lineKey.includes('DEDUCTION') ? (
          <span
            className="rounded-md bg-rose-50 px-1.5 py-0.5 text-xs font-medium text-rose-700"
            data-testid="deduction-badge"
          >
            {home.payroll.deductionLine}
          </span>
        ) : null}
        {line.status !== 'OK' ? <LineStatusBadge status={line.status} /> : null}
        {section && can(PERMISSIONS.PAYROLL_SETTINGS_READ) ? (
          <Link
            className="text-xs text-primary underline-offset-2 hover:underline"
            to={settingsHref(section)}
          >
            {acc.settingsLinks[section]}
          </Link>
        ) : null}
        {line.ratePercent ? (
          <span className="text-xs text-muted-foreground">
            {m.rate}: {line.ratePercent} %
          </span>
        ) : null}
        {line.quantity && !isKpi ? (
          <span className="text-xs text-muted-foreground">
            {isSubstitution(line) ? (
              <>
                {m.lessons}: {line.quantity.replace(/\.0+$/, '')}
              </>
            ) : (
              <>
                {m.quantity}: <Money value={line.quantity} />
              </>
            )}
          </span>
        ) : null}
      </div>
      {isKpi ? <KpiDetails basis={line.basis} /> : null}
      {line.note ? <p className="break-words text-xs text-muted-foreground">{line.note}</p> : null}
      {hasBasis ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 h-7 px-2 text-xs"
            aria-expanded={open}
            aria-label={m.basisFor(label)}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
            {open ? m.hideBasis : m.showBasis}
          </Button>
          {open ? <Basis line={line} own={own} /> : null}
        </div>
      ) : null}
    </li>
  );
}

function KpiDetails({ basis }: { basis: Record<string, unknown> }) {
  const k = useMessages().pay.acc.panel.kpi;
  const items: [string, string | null, boolean][] = [
    [k.plan, basisString(basis, 'plan'), false],
    [k.fact, basisString(basis, 'fact'), false],
    [k.weight, basisString(basis, 'weightPercent'), false],
    [k.fund, basisString(basis, 'fund'), true],
  ];
  return (
    <dl
      className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4"
      data-testid="kpi-details"
    >
      {items.map(([label, value, money]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value === null ? '—' : money ? <Money value={value} /> : value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Basis({ line, own }: { line: PayrollStatementLineView; own: boolean }) {
  const m = useMessages().pay.acc.panel;
  const entries = Object.entries(line.basis).filter(([k]) => m.basisKeys[k] !== undefined);
  const items = own ? [] : line.basisItems;
  if (entries.length === 0 && items.length === 0)
    return <p className="text-xs text-muted-foreground">{m.noBasis}</p>;
  return (
    <div className="mt-1 space-y-2 rounded-lg bg-muted/40 p-2 text-xs" data-testid="basis">
      {entries.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" aria-label={m.basisParams}>
          {entries.map(([k]) => {
            const v = basisString(line.basis, k);
            return (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{m.basisKeys[k]}</dt>
                <dd>{v !== null && MONEY_KEYS.has(k) ? <Money value={v} /> : (v ?? '—')}</dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {items.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-120 text-left">
            <caption className="sr-only">{m.basisItems}</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="pr-2 font-normal">
                  {m.basisColumns.child}
                </th>
                <th scope="col" className="pr-2 font-normal">
                  {m.basisColumns.period}
                </th>
                <th scope="col" className="pr-2 font-normal">
                  {m.basisColumns.attributed}
                </th>
                <th scope="col" className="pr-2 font-normal">
                  {m.basisColumns.rate}
                </th>
                <th scope="col" className="pr-2 font-normal">
                  {m.basisColumns.earned}
                </th>
                <th scope="col" className="font-normal">
                  {m.basisColumns.deferred}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id} className="border-t">
                  <td className="py-1 pr-2">{b.childName ?? '—'}</td>
                  <td className="pr-2">{b.chargePeriod ?? '—'}</td>
                  <td className="pr-2">
                    <Money value={b.attributedAmount} />
                  </td>
                  <td className="pr-2">{b.ratePercent ? `${b.ratePercent} %` : '—'}</td>
                  <td className="pr-2">
                    <Money value={b.earnedAmount} />
                  </td>
                  <td>
                    <Money value={b.deferredAmount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
