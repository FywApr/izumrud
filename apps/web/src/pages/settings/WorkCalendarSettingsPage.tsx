import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { DateField } from '@/components/common/DateField';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { organizationsApi } from '@/shared/api/organizations-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { workCalendarApi, type WorkCalendarDayView } from '@/shared/api/work-calendar-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { isDefaultWorkingDay, isRealIsoDate, weekdayIndex } from './work-calendar-logic';

const NOTE_MAX = 255;

function formatIso(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function ExceptionForm({
  organizationId,
  existing,
  draft,
  onSaved,
}: {
  organizationId: string;
  existing: WorkCalendarDayView[];
  draft: WorkCalendarDayView | null;
  onSaved: () => void;
}) {
  const t = useMessages().wcal;
  const queryClient = useQueryClient();
  const [date, setDate] = useState(draft?.date ?? '');
  const [working, setWorking] = useState(draft?.isWorkingDay ?? false);
  const [note, setNote] = useState(draft?.note ?? '');
  const [submitted, setSubmitted] = useState(false);
  const dateOk = isRealIsoDate(date);
  const noteOk = note.length <= NOTE_MAX;
  const found = dateOk ? existing.find((e) => e.date === date) : undefined;
  const redundant = dateOk && !found && working === isDefaultWorkingDay(date);
  const mutation = useMutation({
    mutationFn: () =>
      workCalendarApi.set(organizationId, {
        date,
        isWorkingDay: working,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(t.saved);
      void queryClient.invalidateQueries({ queryKey: ['work-calendar', organizationId] });
      setDate('');
      setNote('');
      setSubmitted(false);
      onSaved();
    },
  });
  const serverError = mutation.isError ? toApiError(mutation.error) : null;
  return (
    <form
      className="surface space-y-4 p-4 sm:p-5"
      aria-labelledby="wc-form-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setSubmitted(true);
        if (dateOk && noteOk) mutation.mutate();
      }}
    >
      <h2 id="wc-form-title" className="text-lg font-semibold">
        {t.addTitle}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[auto_minmax(0,16rem)_minmax(0,1fr)]">
        <div className="space-y-1.5">
          <Label htmlFor="wc-date">{t.date}</Label>
          <DateField
            id="wc-date"
            value={date}
            onChange={setDate}
            invalidValue="raw"
            forceValidate={submitted}
            aria-describedby={submitted && !dateOk ? 'wc-date-err' : undefined}
          />
          {submitted && !dateOk ? (
            <p id="wc-date-err" role="alert" className="text-xs text-destructive">
              {t.dateRequired}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wc-kind">{t.kind}</Label>
          <select
            id="wc-kind"
            className="h-10 w-full rounded-md border bg-card px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            value={working ? 'work' : 'off'}
            onChange={(e) => setWorking(e.target.value === 'work')}
          >
            <option value="off">{t.kindHoliday}</option>
            <option value="work">{t.kindExtra}</option>
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-2 xl:col-span-1">
          <Label htmlFor="wc-note">{t.note}</Label>
          <Input
            id="wc-note"
            value={note}
            aria-invalid={!noteOk}
            aria-describedby="wc-note-hint"
            onChange={(e) => setNote(e.target.value)}
          />
          <p
            id="wc-note-hint"
            role={noteOk ? undefined : 'alert'}
            className={noteOk ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}
          >
            {noteOk ? t.noteHint : t.noteTooLong}
          </p>
        </div>
      </div>
      {found ? (
        <p className="text-xs text-amber-800" role="note">
          {t.overwrite}
        </p>
      ) : null}
      {redundant ? (
        <p className="text-xs text-muted-foreground" role="note">
          {t.redundant}
        </p>
      ) : null}
      {serverError ? (
        <p role="alert" className="text-sm text-destructive" data-testid="wc-server-error">
          {serverError.message}
        </p>
      ) : null}
      <Button type="submit" disabled={mutation.isPending || (submitted && (!dateOk || !noteOk))}>
        {t.save}
      </Button>
      <p className="text-xs text-muted-foreground">{t.noDelete}</p>
    </form>
  );
}

function CalendarContent({
  organizationId,
  canEdit,
  franchise,
}: {
  organizationId: string;
  canEdit: boolean;
  franchise: boolean;
}) {
  const t = useMessages().wcal;
  const [draft, setDraft] = useState<WorkCalendarDayView | null>(null);
  const [formKey, setFormKey] = useState(0);
  const query = useQuery<WorkCalendarDayView[], ApiError>({
    queryKey: ['work-calendar', organizationId],
    queryFn: () => workCalendarApi.list(organizationId),
  });
  if (query.isLoading) return <LoadingSkeleton variant="card" />;
  if (query.isError)
    return (
      <ErrorState
        title={t.loadError}
        requestId={query.error.requestId}
        onRetry={() => void query.refetch()}
      />
    );
  const rows = query.data ?? [];
  return (
    <div className="space-y-5">
      <section className="surface space-y-2 p-4 sm:p-5" aria-labelledby="wc-week">
        <h2 id="wc-week" className="text-lg font-semibold">
          {t.weekTitle}
        </h2>
        <ul className="flex flex-wrap gap-2" data-testid="wc-week-days">
          {t.weekdays.map((name, i) => (
            <li
              key={name}
              className={
                i < 5
                  ? 'rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground'
                  : 'rounded-md bg-muted px-2.5 py-1 text-xs text-muted-foreground'
              }
            >
              {name}: {i < 5 ? t.working : t.nonWorking}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">{t.weekHint}</p>
      </section>
      <section className="surface min-w-0 space-y-3 p-4 sm:p-5" aria-labelledby="wc-list">
        <h2 id="wc-list" className="text-lg font-semibold">
          {t.exceptionsTitle}
        </h2>
        {rows.length === 0 ? (
          <EmptyState title={t.empty} />
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm" data-testid="wc-table">
              <caption className="sr-only">{t.exceptionsTitle}</caption>
              <thead className="bg-muted/50 text-left text-xs">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t.columns.date}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t.columns.weekday}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t.columns.kind}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t.columns.note}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t.edit}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.date}>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                      {formatIso(r.date)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {t.weekdays[weekdayIndex(r.date)]}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.isWorkingDay ? t.kindExtra : t.kindHoliday}
                    </td>
                    <td className="px-3 py-2 break-words">{r.note ?? '—'}</td>
                    <td className="px-3 py-2 text-right">
                      {canEdit ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t.editLabel(formatIso(r.date))}
                          onClick={() => {
                            setDraft(r);
                            setFormKey((k) => k + 1);
                          }}
                        >
                          {t.edit}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {canEdit ? (
        <>
          {franchise ? (
            <p className="text-xs text-muted-foreground" role="note">
              {t.franchiseNetworkOnly}
            </p>
          ) : null}
          <ExceptionForm
            key={`${organizationId}:${formKey}`}
            organizationId={organizationId}
            existing={rows}
            draft={draft}
            onSaved={() => {
              setDraft(null);
              setFormKey((k) => k + 1);
            }}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground" role="note">
          {t.readOnly}
        </p>
      )}
    </div>
  );
}

/** Рабочий календарь организации: исключения (праздники/переносы); от него зависят сроки отчётов франчайзи (ТЗ 2.5.18). */
export function WorkCalendarSettingsPage() {
  const t = useMessages().wcal;
  const { can } = useAuth();
  const scope = useOrganizationScope(PERMISSIONS.TASKS_READ);
  const accessible = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.TASKS_READ],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.TASKS_READ),
    staleTime: 60_000,
  });
  const org = accessible.data?.find((o) => o.id === scope.organizationId);
  return (
    <div className="space-y-5">
      <PageHeader title={t.title} description={t.subtitle} />
      <p
        className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
        role="note"
        data-testid="wc-deadline-hint"
      >
        {t.deadlineHint}
      </p>
      {accessible.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {accessible.isError ? (
        <ErrorState title={t.loadError} onRetry={() => void accessible.refetch()} />
      ) : null}
      {accessible.data && scope.organizations.length === 0 ? (
        <EmptyState title={t.noOrganizations} />
      ) : null}
      <OrganizationSelect scope={scope} className="max-w-sm" />
      {scope.organizationId ? (
        <CalendarContent
          organizationId={scope.organizationId}
          canEdit={can(PERMISSIONS.TASKS_CONFIGURE)}
          franchise={org?.type === 'FRANCHISE'}
        />
      ) : null}
    </div>
  );
}
