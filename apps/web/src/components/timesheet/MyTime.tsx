import { useQuery } from '@tanstack/react-query';
import { DateField } from '@/components/common/DateField';
import { useState } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { ErrorState } from '@/components/common/ErrorState';
import { toApiError } from '@/shared/api/errors';
import { timesheetApi } from '@/shared/api/timesheet-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { useMessages } from '@/shared/i18n';
import { CheckWidget } from './CheckWidget';
import { EntriesTable } from './EntriesTable';
import { ReportTable } from './ReportTable';
import { daysBetween, MAX_REPORT_DAYS, shiftDate, timesheetKeys } from './timesheet-utils';

/** «Моё время»: отметка прихода/ухода, собственные записи и сравнение с графиком. */
export function MyTime() {
  const t = useMessages().tsh;
  const today = todayInAlmaty();
  const [from, setFrom] = useState(() => shiftDate(today, -13));
  const [to, setTo] = useState(today);
  const rangeOk =
    from !== '' && to !== '' && from <= to && daysBetween(from, to) <= MAX_REPORT_DAYS;
  const my = useQuery({
    queryKey: [...timesheetKeys.my, from, to],
    queryFn: () => timesheetApi.my({ from, to }),
    retry: false,
    enabled: rangeOk,
  });
  const report = useQuery({
    queryKey: timesheetKeys.myReport(from, to),
    queryFn: () => timesheetApi.report({ from, to }),
    retry: false,
    enabled: rangeOk && my.isSuccess,
  });
  // Сервер отвечает 403, если учётная запись не связана с карточкой сотрудника.
  if (my.isError && toApiError(my.error).status === 403) {
    return <EmptyState title={t.mine.notLinkedTitle} description={t.mine.notLinkedText} />;
  }
  if (my.isLoading && !my.data) return <LoadingSkeleton variant="table" />;
  if (my.isError && !my.data)
    return (
      <ErrorState title={t.mine.loadError} error={my.error} onRetry={() => void my.refetch()} />
    );
  return (
    <div className="space-y-6">
      {my.data ? <CheckWidget my={my.data} /> : null}
      <section className="space-y-3" aria-labelledby="ts-my-entries">
        <h2 id="ts-my-entries" className="text-base font-semibold">
          {t.mine.entriesTitle}
        </h2>
        <div className="grid gap-3 sm:max-w-md sm:grid-cols-2">
          <FormField label={t.mine.from}>
            <DateField id="ts-my-from" value={from} max={to || undefined} onChange={setFrom} />
          </FormField>
          <FormField label={t.mine.to}>
            <DateField id="ts-my-to" value={to} min={from || undefined} onChange={setTo} />
          </FormField>
        </div>
        {!rangeOk ? (
          <p role="alert" className="text-sm text-destructive">
            {from > to ? t.sheet.rangeInvalid : t.sheet.rangeTooLong}
          </p>
        ) : null}
        <EntriesTable
          items={my.data?.items}
          isLoading={my.isLoading}
          error={my.error}
          onRetry={() => void my.refetch()}
          emptyTitle={t.mine.entriesEmpty}
          emptyDescription={t.mine.entriesEmptyHint}
          caption={t.mine.entriesTitle}
          showEmployee={false}
        />
      </section>
      <section className="space-y-3" aria-labelledby="ts-my-report">
        <h2 id="ts-my-report" className="text-base font-semibold">
          {t.mine.reportTitle}
        </h2>
        {report.isLoading ? (
          <LoadingSkeleton variant="table" />
        ) : report.isError ? (
          <ErrorState
            title={t.mine.reportLoadError}
            error={report.error}
            onRetry={() => void report.refetch()}
          />
        ) : report.data ? (
          <ReportTable report={report.data} />
        ) : null}
      </section>
    </div>
  );
}
