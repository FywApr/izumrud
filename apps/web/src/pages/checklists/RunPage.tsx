import { PERMISSIONS, type AuditCorrectionInput } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Info, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Link, useParams } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import {
  checklistKeys,
  parseItemIssues,
  RUN_STATUS_TONE,
} from '@/components/checklists/checklist-utils';
import { FindingsBlock } from '@/components/checklists/FindingsBlock';
import { CompleteAuditDialog } from '@/components/checklists/CompleteAuditDialog';
import { CancelRunDialog, RunEvents, RunFacts } from '@/components/checklists/RunParts';
import { RunItemCard } from '@/components/checklists/RunItemCard';
import { Button } from '@/components/ui/button';
import { checklistsApi, type RunKind } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

/**
 * Прохождение чек-листа или аудит (ТЗ 2.5.8, 2.5.11, 2.5.12). Пока прохождение идёт, исполнитель заполняет пункты;
 * после завершения или отмены страница только для чтения. Сервер определяет права (`canEdit`, `canCancel`).
 */
export function RunPage({ kind }: { kind: RunKind }) {
  const { id = '' } = useParams<{ id: string }>();
  const m = useMessages().cl;
  const t = m.run;
  const audit = kind === 'AUDIT';
  const qc = useQueryClient();
  const { can } = useAuth();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [resolved, setResolved] = useState<ReadonlySet<string>>(new Set());
  const query = useQuery({
    queryKey: checklistKeys.run(kind, id),
    queryFn: () => checklistsApi.getRun(kind, id),
  });
  const complete = useMutation({
    mutationFn: (corrections?: AuditCorrectionInput[]) =>
      checklistsApi.complete(kind, id, corrections),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
      toast.success(audit ? t.auditCompleted : t.completed);
    },
  });
  const backTo = `/checklists?tab=${audit ? 'audits' : 'runs'}`;
  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2">
      <Link to={backTo}>
        <ArrowLeft aria-hidden />
        {audit ? m.tabs.audits : m.tabs.runs}
      </Link>
    </Button>
  );

  if (query.isLoading) return <LoadingSkeleton variant="page" />;
  if (query.error || !query.data) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const run = query.data;
  const issues = parseItemIssues(complete.error);
  const markResolved = (itemId: string) => setResolved((prev) => new Set(prev).add(itemId));
  const itemTitles = new Map(
    run.sections.flatMap((s) => s.items.map((i) => [i.id, i.title] as const)),
  );
  const issueIds = Object.keys(issues.byItem).filter((i) => !resolved.has(i));
  const openCritical = run.facts.openCriticalFindings;
  const generalFindings = run.findings.filter((f) => f.itemId === null);
  const tasks = run.findings.filter((f) => f.task);

  function focusItem(itemId: string) {
    const el = document.getElementById(`item-${itemId}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  }

  return (
    <div className="space-y-5 pb-24 md:pb-0">
      <div>{back}</div>
      <PageHeader
        title={run.template.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge label={t.status[run.status]} tone={RUN_STATUS_TONE[run.status]} />
            <span>{audit ? t.auditKind : t.checklistKind}</span>
          </span>
        }
      />

      <section className="surface p-4" aria-label={t.info}>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Meta label={t.branch}>{run.branch.name}</Meta>
          <Meta label={audit ? t.auditor : t.executor}>{run.executor.fullName}</Meta>
          <Meta label={t.performedOn}>{formatDate(run.performedOn)}</Meta>
          <Meta label={t.version}>
            {run.template.version}
            {run.template.standard
              ? ` · ${run.template.standard.code}${run.template.standardVersion ? ` v${run.template.standardVersion}` : ''}`
              : ''}
          </Meta>
          <Meta label={t.started}>{formatDateTime(run.startedAt)}</Meta>
          {run.completedAt ? (
            <Meta label={t.finished}>{formatDateTime(run.completedAt)}</Meta>
          ) : null}
          {run.cancelledAt ? (
            <Meta label={t.cancelledAt}>{formatDateTime(run.cancelledAt)}</Meta>
          ) : null}
        </dl>
      </section>

      {/* Подпись в чек-листе — не ЭЦП: пояснение показывается всегда, пока открыто прохождение. */}
      <div
        className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900"
        data-testid="signature-notice"
      >
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>{run.signatureNotice}</p>
      </div>

      {run.status === 'CANCELLED' ? (
        <div className="rounded-lg border bg-muted/40 p-3 text-sm" role="status">
          <p className="font-medium">{t.cancelledTitle}</p>
          {run.cancelReason ? <p className="text-muted-foreground">{run.cancelReason}</p> : null}
        </div>
      ) : null}
      {run.status === 'COMPLETED' && !run.canEdit ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
          {t.readOnly}
        </p>
      ) : null}
      {audit && run.status === 'COMPLETED' && openCritical > 0 ? (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-900"
          data-testid="critical-open"
        >
          {t.openCritical}: {openCritical}
        </div>
      ) : null}

      {complete.error && (issueIds.length > 0 || issues.general.length > 0) ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900"
          data-testid="complete-errors"
        >
          <p className="font-semibold">{t.completeFailed}</p>
          {issues.general.length > 0 ? (
            <ul className="list-disc pl-5">
              {issues.general.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          ) : null}
          {issueIds.length > 0 ? (
            <ul className="space-y-1">
              {issueIds.map((itemId) => (
                <li key={itemId}>
                  <button
                    type="button"
                    className="text-left font-medium underline underline-offset-2"
                    onClick={() => focusItem(itemId)}
                  >
                    {itemTitles.get(itemId) ?? itemId}
                  </button>
                  : {issues.byItem[itemId]?.join('; ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <RunFacts facts={run.facts} audit={audit} />

      {run.sections.map((s) => (
        <section key={s.id} aria-labelledby={`section-${s.id}`} className="space-y-3">
          <h2 id={`section-${s.id}`} className="text-lg font-semibold">
            {s.title}
          </h2>
          <ul className="space-y-3">
            {s.items.map((item) => (
              <RunItemCard
                key={item.id}
                kind={kind}
                run={run}
                item={item}
                canEdit={run.canEdit}
                issues={
                  complete.error && !resolved.has(item.id) ? (issues.byItem[item.id] ?? []) : []
                }
                onChanged={markResolved}
              />
            ))}
          </ul>
        </section>
      ))}

      {audit && (run.canEdit || generalFindings.length > 0) ? (
        <section className="space-y-3" aria-labelledby="general-findings">
          <h2 id="general-findings" className="text-lg font-semibold">
            {m.findings.general}
          </h2>
          <FindingsBlock
            runId={run.id}
            itemId={null}
            findings={run.findings}
            files={run.files}
            canEdit={run.canEdit}
            completed={run.status === 'COMPLETED'}
          />
        </section>
      ) : null}

      {audit && run.status === 'COMPLETED' ? (
        <section className="surface space-y-2 p-4" aria-labelledby="fix-tasks">
          <h2 id="fix-tasks" className="text-base font-semibold">
            {m.findings.tasksTitle}
          </h2>
          {tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.findings.tasksEmpty}</p>
          ) : (
            <ul className="space-y-1">
              {tasks.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <Link
                    to={`/tasks/${f.task!.id}`}
                    className="font-medium text-primary hover:underline"
                    data-testid="task-link"
                  >
                    {f.task!.number}
                  </Link>
                  <StatusBadge
                    label={f.severityLabel}
                    tone={
                      f.severity === 'CRITICAL'
                        ? 'danger'
                        : f.severity === 'MAJOR'
                          ? 'warning'
                          : 'neutral'
                    }
                  />
                  <span className="break-words text-muted-foreground">{f.description}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="surface space-y-2 p-4" aria-labelledby="run-history">
        <h2 id="run-history" className="text-base font-semibold">
          {m.history.title}
        </h2>
        <RunEvents events={run.events} />
      </section>

      {run.canEdit || run.canCancel ? (
        <div
          className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0"
          data-testid="run-actions"
        >
          <div className="mx-auto flex max-w-screen-xl flex-col gap-2 sm:flex-row sm:justify-end">
            {run.canCancel ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:h-9"
                onClick={() => setCancelOpen(true)}
                data-testid="run-cancel"
              >
                <XCircle aria-hidden />
                {audit ? t.cancelAudit : t.cancelRun}
              </Button>
            ) : null}
            {run.canEdit &&
            can(audit ? PERMISSIONS.AUDITS_CONDUCT : PERMISSIONS.CHECKLISTS_EXECUTE) ? (
              audit && run.findings.some((f) => f.status === 'OPEN') ? (
                <Button
                  type="button"
                  className="h-11 sm:h-9"
                  data-testid="run-complete"
                  disabled={complete.isPending}
                  onClick={() => {
                    setResolved(new Set());
                    setCompleteOpen(true);
                  }}
                >
                  <CheckCircle2 aria-hidden />
                  {t.completeAudit}
                </Button>
              ) : (
                <ConfirmDialog
                  title={audit ? t.confirmAuditTitle : t.confirmTitle}
                  description={audit ? t.confirmAuditText : t.confirmText}
                  confirmLabel={audit ? t.completeAudit : t.complete}
                  onConfirm={async () => {
                    setResolved(new Set());
                    try {
                      await complete.mutateAsync(undefined);
                    } catch {
                      // ошибки показываются на странице списком пунктов
                    }
                  }}
                  trigger={
                    <Button
                      type="button"
                      className="h-11 sm:h-9"
                      data-testid="run-complete"
                      disabled={complete.isPending}
                    >
                      <CheckCircle2 aria-hidden />
                      {complete.isPending ? t.completing : audit ? t.completeAudit : t.complete}
                    </Button>
                  }
                />
              )
            ) : null}
          </div>
        </div>
      ) : null}
      {completeOpen ? (
        <CompleteAuditDialog
          organizationId={run.organizationId}
          findings={run.findings}
          onOpenChange={setCompleteOpen}
          onSubmit={(corrections) => complete.mutateAsync(corrections)}
        />
      ) : null}
      {cancelOpen ? (
        <CancelRunDialog kind={kind} runId={run.id} onOpenChange={setCancelOpen} />
      ) : null}
    </div>
  );
}
