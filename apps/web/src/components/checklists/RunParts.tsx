import { zodResolver } from '@hookform/resolvers/zod';
import type { AuditFactsView, AuditRatingView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi, type RunEventView, type RunKind } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys } from './checklist-utils';

/** Рейтинг аудита: значение только при статусе CALCULATED (методика утверждена); иначе — понятное пояснение. */
export function RatingNote({
  rating,
  compact = false,
}: {
  rating: AuditRatingView;
  compact?: boolean;
}) {
  const t = useMessages().fg.rating;
  if (rating.status === 'CALCULATED' && rating.value !== null) {
    return (
      <p
        className="text-sm text-muted-foreground"
        {...(compact ? {} : { 'data-testid': 'rating-note' })}
      >
        {compact ? null : <>{t.label}: </>}
        <span className="font-semibold text-foreground tabular-nums" data-testid="rating-value">
          {rating.value}
        </span>
        {rating.level ? (
          <>
            {' · '}
            {t.level}: <span className="font-medium text-foreground">{rating.level}</span>
          </>
        ) : null}
        {rating.capped ? <span className="text-amber-800"> · {t.capped}</span> : null}
        {rating.methodologyVersion ? <> · {t.methodology(rating.methodologyVersion)}</> : null}
      </p>
    );
  }
  const text =
    rating.status === 'NO_DATA'
      ? t.noData
      : rating.status === 'NOT_DEFINED'
        ? t.notDefined
        : t.pending;
  return (
    <p
      className="text-sm text-muted-foreground"
      {...(compact ? {} : { 'data-testid': 'rating-note' })}
    >
      {compact ? null : <>{t.label}: </>}
      <span className="font-medium text-foreground">{text}</span>
    </p>
  );
}

function Fact({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** Факты прохождения: только счётчики с сервера, без процентов и баллов. */
export function RunFacts({ facts, audit }: { facts: AuditFactsView; audit: boolean }) {
  const t = useMessages().cl.facts;
  return (
    <section className="surface space-y-3 p-4" aria-label={t.title} data-testid="run-facts">
      <h2 className="text-base font-semibold">{t.title}</h2>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Fact label={t.itemsTotal} value={facts.itemsTotal} />
        <Fact label={t.answered} value={facts.answered} />
        <Fact label={t.requiredTotal} value={facts.requiredTotal} />
        <Fact label={t.requiredAnswered} value={facts.requiredAnswered} />
        {audit ? (
          <>
            <Fact label={t.passed} value={facts.passed} />
            <Fact label={t.failed} value={facts.failed} />
            <Fact label={t.notApplicable} value={facts.notApplicable} />
            <Fact label={t.findingsTotal} value={facts.findingsTotal} />
            <Fact label={t.severity.MINOR} value={facts.findingsBySeverity.MINOR} />
            <Fact label={t.severity.MAJOR} value={facts.findingsBySeverity.MAJOR} />
            <Fact label={t.severity.CRITICAL} value={facts.findingsBySeverity.CRITICAL} />
            <Fact label={t.openCritical} value={facts.openCriticalFindings} />
          </>
        ) : null}
      </dl>
      {audit ? <RatingNote rating={facts.rating} /> : null}
    </section>
  );
}

export function RunEvents({ events }: { events: RunEventView[] }) {
  const t = useMessages().cl.history;
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t.empty}</p>;
  return (
    <ol className="space-y-1.5" aria-label={t.title}>
      {[...events].reverse().map((e) => (
        <li key={e.id} className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
          <span className="text-muted-foreground tabular-nums">{formatDateTime(e.createdAt)}</span>
          <span className="font-medium">{t.kinds[e.kind] ?? e.kind}</span>
          <span className="text-muted-foreground">{e.actor?.fullName ?? ''}</span>
        </li>
      ))}
    </ol>
  );
}

/** Отмена прохождения: причина обязательна (сервер сохраняет её в истории). */
export function CancelRunDialog({
  kind,
  runId,
  onOpenChange,
}: {
  kind: RunKind;
  runId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().cl.cancel;
  const qc = useQueryClient();
  const schema = z.object({
    reason: z.string().trim().min(1, t.reasonRequired).max(2000, t.reasonTooLong),
  });
  const form = useForm<{ reason: string }>({
    resolver: zodResolver(schema) as never,
    defaultValues: { reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: { reason: string }) => checklistsApi.cancel(kind, runId, v.reason.trim()),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
      toast.success(t.done);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <FormField label={t.reason} required error={form.formState.errors.reason}>
            <Textarea rows={3} maxLength={2000} {...form.register('reason')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.back}
            </Button>
            <Button type="submit" variant="destructive" disabled={mutation.isPending}>
              {mutation.isPending ? t.cancelling : t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
