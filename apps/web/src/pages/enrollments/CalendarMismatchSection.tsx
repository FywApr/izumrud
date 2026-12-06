import { PERMISSIONS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock } from 'lucide-react';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { servicesApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

const UTC = { timeZone: 'UTC' } as const;

/**
 * Отчёт Q-CF-01: действующие услуги, у которых плановая дата окончания не последний день месяца
 * (оформлены до перехода на календарные месяцы). Только просмотр: даты не меняются автоматически.
 */
export function CalendarMismatchSection() {
  const m = useMessages().en;
  const { can } = useAuth();
  const allowed = can(PERMISSIONS.SERVICES_READ);
  const report = useQuery({
    queryKey: ['services', 'calendar-mismatch'],
    queryFn: servicesApi.calendarMismatch,
    enabled: allowed,
  });
  if (!allowed) return null;
  return (
    <section className="surface space-y-3 p-5" aria-label={m.cf.mismatchTitle}>
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <CalendarClock className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">{m.cf.mismatchTitle}</h2>
          <p className="text-sm text-muted-foreground" data-testid="mismatch-note">
            {m.cf.mismatchNote}
          </p>
        </div>
      </div>
      {report.isLoading ? (
        <p className="text-sm text-muted-foreground">{m.common.loading}</p>
      ) : report.isError ? (
        <ErrorState
          title={m.cf.mismatchLoadError}
          requestId={toApiError(report.error).requestId}
          onRetry={() => void report.refetch()}
        />
      ) : (report.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.cf.mismatchEmpty}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[720px] text-sm" data-testid="mismatch-table">
            <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
              <tr>
                {[
                  m.cf.mismatchChild,
                  m.cf.mismatchBranch,
                  m.cf.mismatchTariff,
                  m.cf.mismatchStart,
                  m.cf.mismatchPlanned,
                  m.cf.mismatchMonthEnd,
                ].map((h) => (
                  <th key={h} scope="col" className="h-10 px-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(report.data ?? []).map((r) => (
                <tr key={r.serviceId} className="border-t border-border/60">
                  <td className="px-3 py-2">
                    <Link
                      to={`/services/${r.serviceId}`}
                      aria-label={`${m.cf.mismatchOpen}: ${r.childName}`}
                      className="font-medium hover:text-primary hover:underline"
                    >
                      {r.childName}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{r.branch.name}</td>
                  <td className="px-3 py-2">{r.tariffName}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.startDate, UTC)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatDate(r.plannedEndDate, UTC)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.monthEnd, UTC)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
