import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { academyKeys } from '@/components/academy/academy-utils';
import { AssignmentProgress, CertificateButton } from '@/components/academy/AssignmentBits';
import { AttemptVerdict, TestRunner } from '@/components/academy/TestRunner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { MaterialViewer } from '@/components/library/MaterialViewer';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';

const TONE = { NOT_STARTED: 'neutral', IN_PROGRESS: 'info', COMPLETED: 'success' } as const;

/** Курс обучающегося: материалы с отметкой «изучено», тест, история попыток и сертификат. */
export function MyAssignmentPage() {
  const { id = '' } = useParams<{ id: string }>();
  const all = useMessages().acad;
  const t = all.learn;
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: academyKeys.myAssignment(id),
    queryFn: () => academyApi.myAssignment(id),
  });
  const mark = useMutation({
    mutationFn: (itemId: string) => academyApi.completeItem(id, itemId),
    onSuccess: async (d) => {
      toast.success(t.markedStudied);
      qc.setQueryData(academyKeys.myAssignment(id), d);
      await qc.invalidateQueries({ queryKey: academyKeys.my });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.markFailed)),
  });
  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link to="/academy">
        <ArrowLeft aria-hidden />
        {t.back}
      </Link>
    </Button>
  );
  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState title={t.loadError} error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const a = query.data;
  const completed = a.status === 'COMPLETED';
  const closed = completed || a.cancelledAt !== null;
  return (
    <div className="space-y-5">
      {back}
      <PageHeader title={a.courseTitle} description={a.employee.fullName} />
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={all.statuses[a.status]} tone={TONE[a.status]} />
        {a.overdue ? <StatusBadge label={all.overdue} tone="danger" /> : null}
        {a.cancelledAt ? <StatusBadge label={t.cancelled} tone="neutral" /> : null}
        {a.dueAt ? (
          <span className="text-sm text-muted-foreground">
            {all.mine.due}: {formatDate(a.dueAt)}
          </span>
        ) : null}
      </div>
      <AssignmentProgress a={a} />

      {completed ? (
        <section className="surface space-y-2 border-emerald-300 p-4" aria-labelledby="learn-done">
          <h2 id="learn-done" className="text-base font-semibold">
            {t.completedTitle}
          </h2>
          <p className="text-sm text-muted-foreground">{t.completedText}</p>
          {a.certificateId ? (
            <>
              <CertificateButton
                id={a.certificateId}
                label={t.downloadCertificate}
                text={t.downloadCertificate}
              />
              <p className="text-xs text-muted-foreground">{all.certificateNotice}</p>
            </>
          ) : null}
        </section>
      ) : (
        <p className="text-xs text-muted-foreground">{t.certificateOnlyCompleted}</p>
      )}

      <section className="space-y-3" aria-labelledby="learn-materials">
        <h2 id="learn-materials" className="text-base font-semibold">
          {t.materials}
        </h2>
        <ol className="space-y-3">
          {a.items.map((i, idx) => (
            <li key={i.id} className="surface space-y-3 p-4" data-testid="learn-item">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground tabular-nums">{idx + 1}.</span>
                <h3 className="min-w-0 flex-1 font-medium break-words">{i.material.title}</h3>
                {i.completedAt ? (
                  <StatusBadge label={t.studied} tone="success" />
                ) : !closed ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate(i.id)}
                  >
                    <Check aria-hidden />
                    {t.markStudied}
                    <span className="sr-only">: {i.material.title}</span>
                  </Button>
                ) : null}
              </div>
              {i.contentType ? (
                <MaterialViewer
                  content={{
                    contentType: i.contentType,
                    externalUrl: i.externalUrl,
                    file:
                      i.contentType === 'FILE'
                        ? { originalName: i.material.title, contentType: '' }
                        : null,
                  }}
                  label={i.material.title}
                  queryKey={['academy', 'my', 'file', a.id, i.id]}
                  load={() => academyApi.downloadItem(a.id, i.id)}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{t.noContent}</p>
              )}
            </li>
          ))}
        </ol>
      </section>

      {a.test ? <TestRunner assignment={a} /> : null}

      {a.test ? (
        <section className="space-y-3" aria-labelledby="learn-attempts">
          <h2 id="learn-attempts" className="text-base font-semibold">
            {t.attemptsTitle}
          </h2>
          {a.attempts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.attemptsEmpty}</p>
          ) : (
            <ul className="divide-y rounded-lg border bg-card" data-testid="attempts">
              {a.attempts.map((at) => (
                <li key={at.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm">
                  <span className="font-medium">
                    {t.attemptNo} {at.attemptNo}
                  </span>
                  <span className="text-muted-foreground">{formatDateTime(at.submittedAt)}</span>
                  <span>
                    {t.attemptCorrect(at.correctCount, at.totalCount)} ({at.scorePercent} %)
                  </span>
                  <AttemptVerdict attempt={at} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
