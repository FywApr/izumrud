import type { TimesheetReportView } from '@izumrud/shared';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { splitMinutes } from './timesheet-utils';

function Minutes({ value }: { value: number }) {
  const t = useMessages().tsh;
  const { h, m } = splitMinutes(value);
  return <span className="tabular-nums">{t.duration(h, m)}</span>;
}

/**
 * План и факт по дням. План берётся из графика сотрудника; если график не задан — «график не задан», а не ноль.
 * Разница не классифицируется (опоздания и штрафы не рассчитываются).
 */
export function ReportTable({ report }: { report: TimesheetReportView }) {
  const t = useMessages().tsh;
  return (
    <div className="space-y-3" data-testid="plan-fact">
      {!report.hasSchedule ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t.sheet.reportNoSchedule}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{`${t.sheet.reportTitle}: ${report.employee.fullName}`}</caption>
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="p-2 font-medium">
                {t.columns.date}
              </th>
              <th scope="col" className="p-2 font-medium">
                {t.columns.plan}
              </th>
              <th scope="col" className="p-2 font-medium">
                {t.columns.fact}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {report.days.map((d) => (
              <tr key={d.date}>
                <td className="p-2">{formatDate(d.date)}</td>
                <td className="p-2">
                  {d.plannedMinutes === null ? (
                    <span className="text-muted-foreground">{t.noSchedule}</span>
                  ) : (
                    <span>
                      <Minutes value={d.plannedMinutes} />
                      {d.plannedIntervals.length > 0 ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {d.plannedIntervals.map((i) => `${i.from}–${i.to}`).join(', ')}
                        </span>
                      ) : null}
                    </span>
                  )}
                </td>
                <td className="p-2">
                  <Minutes value={d.actualMinutes} />
                  {d.openEntry ? (
                    <span className="ml-2">
                      <StatusBadge label={t.sheet.openDay} tone="info" />
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted/30 font-medium">
            <tr>
              <th scope="row" className="p-2 text-left">
                {t.sheet.reportTotals}
              </th>
              <td className="p-2">
                {report.plannedMinutes === null ? (
                  <span className="text-muted-foreground">{t.noSchedule}</span>
                ) : (
                  <Minutes value={report.plannedMinutes} />
                )}
              </td>
              <td className="p-2">
                <Minutes value={report.actualMinutes} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
