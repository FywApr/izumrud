import type { ReportResult, ReportResultColumn, ReportResultRow } from '@izumrud/shared';
import { Info } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { Pagination } from '@/components/common/Pagination';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { fill, formatCell, type DrillTarget } from './report-utils';

const PAGE_SIZES = [50, 100, 200, 500];

interface Props {
  result: ReportResult;
  /** Ключи показателей, у которых есть детализация (из каталога); null — без ограничения. */
  drillMeasures?: ReadonlySet<string> | null;
  onDrill?: (target: DrillTarget) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  /** Идёт загрузка другой страницы (таблица остаётся на экране). */
  busy?: boolean;
}

const isNumeric = (c: ReportResultColumn) =>
  c.role === 'measure' && c.type !== 'text' && c.type !== 'date';

function rowLabel(row: ReportResultRow, columns: ReportResultColumn[]): string {
  return columns
    .filter((c) => c.role === 'dimension')
    .map((c) => row.values[c.key])
    .filter((v) => v !== null && v !== undefined && v !== '')
    .join(' / ');
}

/** Таблица результата отчёта: липкий заголовок, прокрутка внутри контейнера, итоги, детализация ячеек. */
export function ReportResultTable({
  result,
  drillMeasures = null,
  onDrill,
  onPageChange,
  onPageSizeChange,
  busy,
}: Props) {
  const m = useMessages();
  const t = m.rep;
  const canDrill = Boolean(result.drillable && result.query && onDrill);

  if (result.rows.length === 0 && result.totalRows === 0) {
    return <EmptyState title={t.emptyTitle} description={t.emptyText} />;
  }

  const drillable = (c: ReportResultColumn, value: unknown) =>
    canDrill &&
    c.role === 'measure' &&
    Boolean(c.measureKey) &&
    (drillMeasures === null || drillMeasures.has(c.measureKey as string)) &&
    value !== null &&
    value !== undefined;

  const cell = (
    c: ReportResultColumn,
    value: string | number | null | undefined,
    rowKeys: Record<string, string | null>,
    label: string,
  ) => {
    const text = formatCell(c, value);
    if (!drillable(c, value)) return text;
    return (
      <button
        type="button"
        className="rounded px-1 underline decoration-dotted underline-offset-4 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        aria-label={fill(t.drillCellLabel, {
          row: label || t.totals,
          column: c.label,
          value: text,
        })}
        onClick={() =>
          onDrill?.({
            rowKeys,
            ...(c.columnValue !== undefined ? { columnValue: c.columnValue } : {}),
            measure: c.measureKey as string,
            rowLabel: label || t.totals,
            columnLabel: c.label,
            value: text,
          })
        }
      >
        {text}
      </button>
    );
  };

  const th = 'sticky top-0 z-10 bg-muted px-3 py-2 font-medium whitespace-nowrap';
  return (
    <section className="space-y-3" aria-label={t.resultTitle} aria-busy={busy}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-base font-semibold">{result.title}</h2>
        <p className="text-xs text-muted-foreground">
          {result.period ? `${t.periodLabel}: ${result.period.from} — ${result.period.to}. ` : ''}
          {t.generatedAt}: {formatDateTime(result.generatedAt)}
        </p>
      </div>
      {canDrill ? <p className="text-xs text-muted-foreground">{t.drillHint}</p> : null}
      <div
        className={cn(
          'surface max-h-[70vh] overflow-auto overscroll-contain',
          busy && 'opacity-60 transition-opacity',
        )}
        tabIndex={0}
        role="region"
        aria-label={result.title}
      >
        <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {result.columns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(th, 'border-b', isNumeric(c) ? 'text-right' : 'text-left')}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, i) => {
              const label = rowLabel(row, result.columns);
              return (
                <tr key={i} className="hover:bg-muted/40">
                  {result.columns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        'border-b px-3 py-2',
                        isNumeric(c) ? 'text-right tabular-nums' : 'text-left',
                      )}
                    >
                      {cell(c, row.values[c.key], row.keys, label)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {result.totals ? (
            <tfoot>
              <tr className="font-semibold">
                {result.columns.map((c, idx) => {
                  const value = result.totals?.[c.key];
                  return (
                    <td
                      key={c.key}
                      className={cn(
                        'sticky bottom-0 border-t bg-muted px-3 py-2',
                        isNumeric(c) ? 'text-right tabular-nums' : 'text-left',
                      )}
                    >
                      {idx === 0 &&
                      c.role === 'dimension' &&
                      (value === null || value === undefined)
                        ? t.totals
                        : cell(c, value, {}, '')}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <Pagination
        page={result.page}
        pageSize={result.pageSize}
        total={result.totalRows}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        pageSizeOptions={PAGE_SIZES}
        entityLabel={t.rowsShown}
      />
      {result.notes.length > 0 ? (
        <aside className="rounded-xl border bg-card p-3 text-sm" aria-label={t.notesTitle}>
          <p className="mb-1 flex items-center gap-2 font-medium">
            <Info className="size-4 text-muted-foreground" aria-hidden />
            {t.notesTitle}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </aside>
      ) : null}
    </section>
  );
}
