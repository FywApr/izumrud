import type {
  PnlFigureSet,
  PnlFixationColumns,
  PnlReport,
  PnlRow,
  PnlRevenueColumn,
  PnlUnavailable,
} from '@izumrud/shared';
import { Fragment } from 'react';
import { ScrollRegion } from '@/components/common/ScrollRegion';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import {
  DRILL_METRIC,
  STATEMENT_GROUPS,
  STATEMENT_LINES,
  columnGroup,
  figureValue,
  figuresFor,
  rowFigures,
  unavailableTip,
  type FixationView,
  type StatementGroup,
} from './pnl-utils';

export interface DrillTarget {
  metric: NonNullable<(typeof DRILL_METRIC)[keyof typeof DRILL_METRIC]>;
  branchId?: string;
  directionId?: string;
  label: string;
  value: string;
}

/** Недоступная величина: «—» с подсказкой (фокусируется с клавиатуры; не подменяется нулём). */
export function UnavailableValue({ tip }: { tip: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          role="img"
          aria-label={tip}
          className="cursor-help rounded-sm px-1 text-muted-foreground underline decoration-dotted underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          —
        </span>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

function MoneyText({ value, strong }: { value: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        'whitespace-nowrap tabular-nums',
        strong && 'font-semibold',
        value.startsWith('-') && 'text-rose-600',
      )}
    >
      {formatMoney(value)}
    </span>
  );
}

function Cell({
  value,
  keyName,
  unavailable,
  strong,
  drill,
  label,
  onDrill,
}: {
  value: string | null;
  keyName: string;
  unavailable: readonly PnlUnavailable[];
  strong?: boolean;
  drill?: DrillTarget | null;
  label: string;
  onDrill?: (t: DrillTarget) => void;
}) {
  const m = useMessages();
  if (value === null) return <UnavailableValue tip={unavailableTip(unavailable, keyName, m)} />;
  if (drill) {
    return (
      <button
        type="button"
        aria-label={m.pnl.drillCell(label, formatMoney(value))}
        className="rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => onDrill?.(drill)}
      >
        <MoneyText value={value} {...(strong ? { strong } : {})} />
      </button>
    );
  }
  return <MoneyText value={value} {...(strong ? { strong } : {})} />;
}

const GROUP_ROW_CLASS: Record<StatementGroup, string> = {
  income: '',
  reference: 'bg-muted/40 text-muted-foreground',
  expenses: '',
  result: 'bg-accent/50',
};

interface StatementProps {
  report: PnlReport;
  branchId?: string;
  onDrill: (t: DrillTarget) => void;
}

/** Основной отчёт: доходы / справочно / расходы / результат; для зафиксированного месяца — три колонки. */
export function PnlStatement({ report, branchId, onDrill }: StatementProps) {
  const m = useMessages();
  const t = m.pnl;
  const fixed: PnlFixationColumns | null = report.totalsFixation;
  const columns: { id: string; label: string; figures: PnlFigureSet; live: boolean }[] = fixed
    ? [
        { id: 'atFixation', label: t.cols.atFixation, figures: fixed.atFixation, live: false },
        {
          id: 'afterFixation',
          label: t.cols.afterFixation,
          figures: fixed.afterFixation,
          live: false,
        },
        { id: 'total', label: t.cols.total, figures: fixed.total, live: true },
      ]
    : [{ id: 'single', label: t.value, figures: report.totals, live: true }];

  return (
    <ScrollRegion label={t.statementCaption}>
      <table className="w-full min-w-[26rem] border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{t.statementCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className="bg-muted px-3 py-2 text-left font-medium">
              {t.line}
            </th>
            {columns.map((c) => (
              <th key={c.id} scope="col" className="bg-muted px-3 py-2 text-right font-medium">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {STATEMENT_GROUPS.map((g) => (
            <Fragment key={g}>
              <tr>
                <th
                  scope="colgroup"
                  colSpan={columns.length + 1}
                  className="border-t bg-card px-3 pt-4 pb-1 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                >
                  {t.groups[g]}
                </th>
              </tr>
              {STATEMENT_LINES.filter((l) => l.group === g).map((l) => {
                const label = t.figures[l.key];
                const metric = DRILL_METRIC[l.key];
                return (
                  <tr key={l.key} className={GROUP_ROW_CLASS[g]}>
                    <th
                      scope="row"
                      className={cn(
                        'border-t px-3 py-2 text-left font-normal',
                        l.strong && 'font-semibold',
                      )}
                    >
                      {label}
                    </th>
                    {columns.map((c) => {
                      const raw =
                        l.key === 'positiveBalances'
                          ? c.live
                            ? report.positiveBalances
                            : null
                          : figureValue(c.figures, l.key);
                      const drill: DrillTarget | null =
                        metric && c.live && raw !== null
                          ? {
                              metric,
                              ...(branchId ? { branchId } : {}),
                              label,
                              value: formatMoney(raw),
                            }
                          : null;
                      return (
                        <td key={c.id} className="border-t px-3 py-2 text-right">
                          {l.key === 'positiveBalances' && !c.live ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <Cell
                              value={raw}
                              keyName={l.key}
                              unavailable={report.unavailable}
                              label={label}
                              drill={drill}
                              onDrill={onDrill}
                              {...(l.strong ? { strong: true } : {})}
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

export interface BranchColumn {
  key: string;
  label: string;
  unavailable?: boolean;
}

interface BranchTableProps {
  caption: string;
  rows: PnlRow[];
  totals: PnlFigureSet;
  totalsFixation: PnlFixationColumns | null;
  columns: (BranchColumn | PnlRevenueColumn)[];
  view: FixationView;
  unavailable: readonly PnlUnavailable[];
  /** Переход к первичным операциям (только для «живых» значений). */
  onDrill: (t: DrillTarget) => void;
}

/** Таблица филиалов и направлений; колонки сгруппированы: доход / справочно / расходы / результат. */
export function BranchTable({
  caption,
  rows,
  totals,
  totalsFixation,
  columns,
  view,
  unavailable,
  onDrill,
}: BranchTableProps) {
  const m = useMessages();
  const t = m.pnl;
  const live = !totalsFixation || view === 'total';
  const order: StatementGroup[] = ['income', 'reference', 'expenses', 'result'];
  const sorted = order.flatMap((g) => columns.filter((c) => columnGroup(c.key) === g));
  const groups = order
    .map((g) => ({ g, n: sorted.filter((c) => columnGroup(c.key) === g).length }))
    .filter((x) => x.n > 0);
  const totalFig = figuresFor(totals, totalsFixation, view);

  function drillFor(
    key: string,
    row: PnlRow | null,
    value: string | null,
    label: string,
  ): DrillTarget | null {
    const metric = DRILL_METRIC[key as keyof typeof DRILL_METRIC];
    if (!metric || value === null || !live) return null;
    if (row && row.branchId === null) return null;
    if (!row) return null;
    return {
      metric,
      ...(row.branchId ? { branchId: row.branchId } : {}),
      ...(row.level === 'DIRECTION' ? { directionId: row.directionId ?? 'none' } : {}),
      label: `${row.branchName}${row.level === 'DIRECTION' ? ` / ${row.directionName ?? t.byBranch.noDirection}` : ''} — ${label}`,
      value: formatMoney(value),
    };
  }

  return (
    <ScrollRegion label={caption}>
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <td className="sticky left-0 z-10 min-w-40 bg-muted" />
            {groups.map(({ g, n }) => (
              <th
                key={g}
                scope="colgroup"
                colSpan={n}
                className={cn(
                  'border-l bg-muted px-3 py-1 text-center text-xs font-semibold tracking-wide uppercase',
                  g === 'reference' && 'text-muted-foreground',
                )}
              >
                {t.groups[g]}
              </th>
            ))}
          </tr>
          <tr>
            <th
              scope="col"
              className="sticky left-0 z-10 min-w-40 bg-muted px-3 py-2 text-left align-bottom font-medium"
            >
              {t.byBranch.branch}
            </th>
            {sorted.map((c) => (
              <th
                key={c.key}
                scope="col"
                className="min-w-28 border-l bg-muted px-3 py-2 text-right align-bottom leading-tight font-medium"
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const fig = rowFigures(row, view);
            const dir = row.level === 'DIRECTION';
            const name = row.branchId === null ? t.byBranch.noBranch : row.branchName;
            return (
              <tr key={`${row.branchId ?? 'none'}-${row.directionId ?? 'b'}-${i}`}>
                <th
                  scope="row"
                  className={cn(
                    'sticky left-0 z-10 min-w-40 border-t bg-card px-3 py-2 text-left',
                    dir ? 'pl-6 font-normal text-muted-foreground' : 'font-medium',
                  )}
                >
                  {dir ? (row.directionName ?? t.byBranch.noDirection) : name}
                </th>
                {sorted.map((c) => {
                  const v = c.unavailable ? null : figureValue(fig, c.key);
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        'border-t border-l px-3 py-2 text-right',
                        columnGroup(c.key) === 'reference' && 'bg-muted/40 text-muted-foreground',
                      )}
                    >
                      <Cell
                        value={v}
                        keyName={c.key}
                        unavailable={unavailable}
                        label={c.label}
                        drill={drillFor(c.key, row, v, c.label)}
                        onDrill={onDrill}
                        strong={c.key === 'incomeAfterCorrections' || c.key === 'financialResult'}
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
          <tr className="bg-accent/40">
            <th
              scope="row"
              className="sticky left-0 z-10 min-w-40 border-t bg-accent px-3 py-2 text-left font-semibold"
            >
              {m.common.total}
            </th>
            {sorted.map((c) => (
              <td key={c.key} className="border-t border-l px-3 py-2 text-right">
                <Cell
                  value={c.unavailable ? null : figureValue(totalFig, c.key)}
                  keyName={c.key}
                  unavailable={unavailable}
                  label={c.label}
                  strong
                />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </ScrollRegion>
  );
}
