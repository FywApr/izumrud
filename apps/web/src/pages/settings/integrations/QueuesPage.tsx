import { PERMISSIONS, type QueueCountsView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { registryApi, registryKeys } from '@/shared/api/integrations-registry-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { eventKindLabel, logStatusLabel, providerLabel, queueLabel } from './registry-labels';

function FailedJobs({ queue, canRetry }: { queue: string; canRetry: boolean }) {
  const m = useMessages();
  const t = m.reg.queues;
  const queueName = queueLabel(queue, m);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: registryKeys.failed(queue),
    queryFn: () => registryApi.failedJobs(queue),
  });
  const retry = useMutation({
    mutationFn: (id: string) => registryApi.retryJob(queue, id),
    onSuccess: () => {
      toast.success(t.retried);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.retryFailed)),
  });
  return (
    <section className="surface space-y-2 p-4" aria-label={t.failedTitle(queueName)}>
      <h3 className="text-sm font-semibold">{t.failedTitle(queueName)}</h3>
      {query.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          title={t.failedLoadError}
          onRetry={() => void query.refetch()}
        />
      ) : (query.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.failedEmpty}</p>
      ) : (
        <Table>
          <caption className="sr-only">{t.failedTitle(queueName)}</caption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t.job}</TableHead>
              <TableHead scope="col">{t.attempts}</TableHead>
              <TableHead scope="col">{t.reason}</TableHead>
              <TableHead scope="col">{t.when}</TableHead>
              {canRetry ? <TableHead scope="col" /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(query.data ?? []).map((j) => (
              <TableRow key={j.id ?? j.name}>
                <TableCell>{j.name}</TableCell>
                <TableCell className="tabular-nums">{j.attemptsMade}</TableCell>
                <TableCell className="max-w-96 break-words whitespace-normal">
                  {j.failedReason}
                </TableCell>
                <TableCell>{formatDateTime(j.failedAt)}</TableCell>
                {canRetry ? (
                  <TableCell>
                    {j.id ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={retry.isPending}
                        aria-label={t.retryLabel(j.id)}
                        onClick={() => retry.mutate(j.id as string)}
                      >
                        {t.retry}
                      </Button>
                    ) : null}
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/** Мониторинг очередей (ТЗ 2.5.15): BullMQ, outbox CRM, события в конечной ошибке; повтор по праву управления. */
export function QueuesPage() {
  const m = useMessages();
  const t = m.reg.queues;
  const { can } = useAuth();
  const qc = useQueryClient();
  const canRetry = can(PERMISSIONS.INTEGRATIONS_REGISTRY_MANAGE);
  const [open, setOpen] = useState<string | null>(null);
  const query = useQuery({ queryKey: registryKeys.queues, queryFn: () => registryApi.queues() });
  const retryEvent = useMutation({
    mutationFn: (id: string) => registryApi.retryEvent(id),
    onSuccess: () => {
      toast.success(t.retried);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.retryFailed)),
  });
  const COLS: (keyof QueueCountsView['counts'])[] = [
    'waiting',
    'active',
    'delayed',
    'failed',
    'completed',
  ];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.description}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RotateCw aria-hidden />
          {t.refresh}
        </Button>
      </div>
      {query.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.isError || !query.data ? (
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <section className="space-y-2" aria-labelledby="q-bull">
            <h2 id="q-bull" className="text-base font-semibold">
              {t.bull}
            </h2>
            <div className="surface">
              <Table>
                <caption className="sr-only">{t.bullCaption}</caption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t.name}</TableHead>
                    {COLS.map((c) => (
                      <TableHead key={c} scope="col">
                        {t[c]}
                      </TableHead>
                    ))}
                    <TableHead scope="col" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.data.bullQueues.map((q) => (
                    <TableRow key={q.name}>
                      <TableHead scope="row">
                        {queueLabel(q.name, m)}
                        {q.isPaused ? ` (${t.paused})` : ''}
                      </TableHead>
                      {COLS.map((c) => (
                        <TableCell key={c} className="tabular-nums">
                          {q.counts[c]}
                        </TableCell>
                      ))}
                      <TableCell>
                        {q.counts.failed > 0 ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            aria-label={t.showFailedLabel(queueLabel(q.name, m))}
                            aria-expanded={open === q.name}
                            onClick={() => setOpen(open === q.name ? null : q.name)}
                          >
                            {t.showFailed}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {open ? <FailedJobs queue={open} canRetry={canRetry} /> : null}
          </section>

          <section className="space-y-2" aria-labelledby="q-outbox">
            <h2 id="q-outbox" className="text-base font-semibold">
              {t.outbox}
            </h2>
            {Object.keys(query.data.crmOutbox).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.outboxEmpty}</p>
            ) : (
              <dl className="surface grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-5">
                {Object.entries(query.data.crmOutbox).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-[11px] text-muted-foreground">{logStatusLabel(k, m)}</dt>
                    <dd className="text-lg font-semibold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="space-y-2" aria-labelledby="q-dead">
            <h2 id="q-dead" className="text-base font-semibold">
              {t.dead}
            </h2>
            {!canRetry ? <p className="text-xs text-muted-foreground">{t.noRetryRight}</p> : null}
            {query.data.deadEvents.length === 0 ? (
              <p className="surface p-4 text-sm text-muted-foreground">{t.deadEmpty}</p>
            ) : (
              <div className="surface">
                <Table>
                  <caption className="sr-only">{t.deadCaption}</caption>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t.kind}</TableHead>
                      <TableHead scope="col">{t.attempts}</TableHead>
                      <TableHead scope="col">{t.lastError}</TableHead>
                      <TableHead scope="col">{t.when}</TableHead>
                      {canRetry ? <TableHead scope="col" /> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {query.data.deadEvents.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell>
                          {providerLabel(e.provider)} · {eventKindLabel(e.kind)}
                        </TableCell>
                        <TableCell className="tabular-nums">{e.attempts}</TableCell>
                        <TableCell className="max-w-96 break-words whitespace-normal">
                          {e.lastError ?? '—'}
                        </TableCell>
                        <TableCell>{formatDateTime(e.updatedAt)}</TableCell>
                        {canRetry ? (
                          <TableCell>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={retryEvent.isPending}
                              aria-label={t.retryEventLabel(eventKindLabel(e.kind))}
                              onClick={() => retryEvent.mutate(e.id)}
                            >
                              {t.retry}
                            </Button>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
