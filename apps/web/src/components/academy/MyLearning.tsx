import type { AcademyAssignmentView } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { academyKeys } from './academy-utils';
import { AssignmentProgress, CertificateButton } from './AssignmentBits';

const TONE = { NOT_STARTED: 'neutral', IN_PROGRESS: 'info', COMPLETED: 'success' } as const;

function AssignmentCard({ a }: { a: AcademyAssignmentView }) {
  const m = useMessages().acad;
  const t = m.mine;
  return (
    <li className="surface flex min-w-0 flex-col gap-3 p-4" data-testid="my-assignment">
      <h3 className="text-base font-semibold break-words">{a.courseTitle}</h3>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge label={m.statuses[a.status]} tone={TONE[a.status]} />
        {a.overdue ? <StatusBadge label={m.overdue} tone="danger" /> : null}
      </div>
      <AssignmentProgress a={a} />
      <p className="text-xs text-muted-foreground">
        {t.due}: {a.dueAt ? formatDate(a.dueAt) : t.noDue}
        {a.hasTest ? ` · ${t.test}: ${t.attempts(a.attemptsCount)}` : ''}
      </p>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link to={`/academy/my/${a.id}`}>
            {t.open}
            <span className="sr-only">: {a.courseTitle}</span>
          </Link>
        </Button>
        {a.certificateId ? (
          <CertificateButton
            id={a.certificateId}
            label={`${t.downloadCertificate}: ${a.courseTitle}`}
            text={t.downloadCertificate}
          />
        ) : null}
      </div>
    </li>
  );
}

/** «Моё обучение»: назначенные курсы, сертификаты и записи аттестации текущего сотрудника. */
export function MyLearning() {
  const m = useMessages().acad;
  const t = m.mine;
  const list = useQuery({
    queryKey: [...academyKeys.my, 'list'],
    queryFn: academyApi.myAssignments,
  });
  const certs = useQuery({
    queryKey: [...academyKeys.my, 'certificates'],
    queryFn: academyApi.myCertificates,
  });
  const atts = useQuery({
    queryKey: [...academyKeys.my, 'attestations'],
    queryFn: academyApi.myAttestations,
  });
  return (
    <div className="space-y-6">
      <section className="space-y-3" aria-labelledby="my-courses">
        <h2 id="my-courses" className="text-base font-semibold">
          {t.title}
        </h2>
        {list.isLoading ? (
          <LoadingSkeleton variant="table" />
        ) : list.isError ? (
          <ErrorState title={t.loadError} error={list.error} onRetry={() => void list.refetch()} />
        ) : (list.data ?? []).length === 0 ? (
          <EmptyState title={t.empty} description={t.emptyHint} />
        ) : (
          <ul aria-label={t.listLabel} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {(list.data ?? []).map((a) => (
              <AssignmentCard key={a.id} a={a} />
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-3" aria-labelledby="my-certs">
        <h2 id="my-certs" className="text-base font-semibold">
          {t.certificates}
        </h2>
        <p className="text-xs text-muted-foreground">{m.certificateNotice}</p>
        {certs.isError ? (
          <ErrorState
            title={t.certificatesError}
            error={certs.error}
            onRetry={() => void certs.refetch()}
          />
        ) : (certs.data ?? []).length === 0 ? (
          !certs.isLoading ? (
            <p className="text-sm text-muted-foreground">{t.certificatesEmpty}</p>
          ) : null
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {(certs.data ?? []).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{c.courseTitle}</p>
                  <p className="text-xs text-muted-foreground">
                    № {c.number} · {t.completedOn} {formatDate(c.completedAt)}
                  </p>
                </div>
                <CertificateButton
                  id={c.id}
                  label={`${t.downloadCertificate}: ${c.courseTitle}`}
                  text={t.downloadCertificate}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-3" aria-labelledby="my-atts">
        <h2 id="my-atts" className="text-base font-semibold">
          {t.attestations}
        </h2>
        {atts.isError ? (
          <ErrorState
            title={t.attestationsError}
            error={atts.error}
            onRetry={() => void atts.refetch()}
          />
        ) : (atts.data ?? []).length === 0 ? (
          !atts.isLoading ? (
            <p className="text-sm text-muted-foreground">{t.attestationsEmpty}</p>
          ) : null
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {(atts.data ?? []).map((a) => (
              <li key={a.id} className="space-y-1 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    label={m.results[a.result]}
                    tone={a.result === 'PASSED' ? 'success' : 'danger'}
                  />
                  <span className="text-sm text-muted-foreground">{formatDate(a.attestedOn)}</span>
                </div>
                {a.comment ? <p className="text-sm break-words">{a.comment}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
