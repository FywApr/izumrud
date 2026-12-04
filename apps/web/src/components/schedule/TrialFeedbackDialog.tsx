import type { TrialFeedbackView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { trialsApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { FeedbackIcon } from './schedule-ui';

/**
 * «Обратная связь после пробного занятия» (ТЗ 2.1.21, 2.1.26): пустая форма для незаполненной,
 * просмотр с редактированием по правам и историей внесения/изменений — для заполненной.
 * Обязательный перечень экспертных оценок в ТЗ не задан — форма содержит наблюдения и рекомендации.
 */
export function TrialFeedbackDialog({
  bookingId,
  onClose,
}: {
  bookingId: string | null;
  onClose: () => void;
}) {
  const m = useMessages().sch;
  const t = m.trials;
  const fb = useQuery({
    queryKey: ['trials', 'feedback', bookingId],
    queryFn: () => trialsApi.feedback(bookingId!),
    enabled: bookingId !== null,
  });
  const data = fb.data;
  return (
    <Dialog open={bookingId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {data ? <FeedbackIcon value={data.indicator} /> : null}
            {t.feedbackTitle}
          </DialogTitle>
          <DialogDescription>
            {data?.dueAt && !data.feedback ? t.feedbackDue(formatDateTime(data.dueAt)) : ''}
          </DialogDescription>
        </DialogHeader>
        {data ? (
          <FeedbackForm
            key={`${data.bookingId}:${data.feedback?.version ?? 0}`}
            data={data}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function FeedbackForm({ data, onClose }: { data: TrialFeedbackView; onClose: () => void }) {
  const m = useMessages().sch;
  const t = m.trials;
  const qc = useQueryClient();
  const [comment, setComment] = useState(data.feedback?.comment ?? '');
  const [recommendations, setRecommendations] = useState(data.feedback?.recommendations ?? '');
  const [reason, setReason] = useState('');
  const filled = Boolean(data.feedback);
  const save = useMutation({
    mutationFn: () =>
      trialsApi.saveFeedback(data.bookingId, {
        comment,
        recommendations: recommendations || null,
        reason: reason || null,
        expectedVersion: data.feedback?.version ?? null,
      }),
    onSuccess: (next) => {
      qc.setQueryData(['trials', 'feedback', data.bookingId], next);
      void qc.invalidateQueries({ queryKey: ['trials'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      toast.success(t.feedbackSaved);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="fb-comment">{t.feedbackComment} *</Label>
          <Textarea
            id="fb-comment"
            rows={4}
            value={comment}
            disabled={!data.canEdit}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="fb-rec">{t.feedbackRecommendations}</Label>
          <Textarea
            id="fb-rec"
            rows={3}
            value={recommendations}
            disabled={!data.canEdit}
            onChange={(e) => setRecommendations(e.target.value)}
          />
        </div>
        {filled && data.canEdit ? (
          <div className="space-y-1.5">
            <Label htmlFor="fb-reason">{t.feedbackReason} *</Label>
            <Textarea id="fb-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        ) : null}
        {data.revisions.length ? (
          <section aria-label={t.revisions}>
            <h3 className="mb-1 text-sm font-medium">{t.revisions}</h3>
            <ol className="space-y-1.5 text-xs" data-testid="feedback-revisions">
              {data.revisions.map((r) => (
                <li key={r.version} className="rounded-md border p-2">
                  <span className="font-medium">
                    v{r.version} · {r.author?.fullName ?? '—'} · {formatDateTime(r.createdAt)}
                  </span>
                  {r.reason ? <span className="block">{r.reason}</span> : null}
                  <span className="block break-words text-muted-foreground">{r.comment}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {m.close}
        </Button>
        {data.canEdit ? (
          <Button
            disabled={!comment.trim() || (filled && !reason.trim()) || save.isPending}
            onClick={() => save.mutate()}
            data-testid="feedback-save"
          >
            {m.save}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
