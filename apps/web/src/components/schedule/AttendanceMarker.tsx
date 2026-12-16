import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  ATTENDANCE_STATUS_SHORT,
  type AttendanceStatus,
  type LessonRoster,
  type RosterRow,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, History, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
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
import { cn } from '@/lib/utils';
import { toApiError } from '@/shared/api/errors';
import { attendanceApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { TrialFeedbackDialog } from './TrialFeedbackDialog';
import { clockOf } from './schedule-dates';
import { FeedbackIcon } from './schedule-ui';

const ACTIVE: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-emerald-600 text-white border-emerald-600',
  ABSENT: 'bg-rose-600 text-white border-rose-600',
  SICK: 'bg-amber-500 text-white border-amber-500',
  VACATION: 'bg-sky-600 text-white border-sky-600',
  NOT_ADMITTED: 'bg-slate-600 text-white border-slate-600',
};

interface Pending {
  row: RosterRow;
  status: AttendanceStatus;
  comment: string | null;
}

/**
 * Отметка посещаемости (ТЗ 2.1.21, 2.1.24, 2.1.28): каждый ребёнок отмечается отдельно одним
 * нажатием (массовой отметки нет намеренно); изменение существующей отметки — с причиной;
 * медицинский статус — предупреждение, отметку не блокирует.
 */
export function AttendanceMarker({ lessonId }: { lessonId: string }) {
  const m = useMessages().sch;
  const a = m.attendance;
  const qc = useQueryClient();
  const roster = useQuery({
    queryKey: ['attendance', 'roster', lessonId],
    queryFn: () => attendanceApi.roster(lessonId),
  });
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [commentFor, setCommentFor] = useState<RosterRow | null>(null);
  const [comment, setComment] = useState('');
  const [historyFor, setHistoryFor] = useState<RosterRow | null>(null);
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);

  const mark = useMutation({
    mutationFn: (p: Pending & { reason?: string }) =>
      attendanceApi.mark(lessonId, {
        childId: p.row.child.id,
        status: p.status,
        comment: p.comment,
        reason: p.reason ?? null,
        expectedVersion: p.row.mark?.version ?? null,
      }),
    onSuccess: (data) => {
      qc.setQueryData<LessonRoster>(['attendance', 'roster', lessonId], data);
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      setPending(null);
      setReason('');
      setCommentFor(null);
      toast.success(a.saved);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });

  const data = roster.data;
  if (roster.isLoading) return <p className="text-sm text-muted-foreground">…</p>;
  if (!data) return null;
  const marked = data.rows.filter((r) => r.mark).length;

  const choose = (row: RosterRow, status: AttendanceStatus) => {
    if (!data.canMark) return;
    if (row.mark?.status === status) return;
    if (row.mark) {
      setPending({ row, status, comment: row.mark.comment });
      return;
    }
    mark.mutate({ row, status, comment: null });
  };

  return (
    <div className="@container space-y-3" data-testid="attendance-marker">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium" data-testid="attendance-progress">
          {a.progress(marked, data.rows.length)}
        </span>
        <span className="text-xs text-muted-foreground">{a.finance}</span>
      </div>
      {!data.markable ? (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          {data.markableReason}
        </p>
      ) : !data.canMark ? (
        <p className="text-xs text-muted-foreground">{a.readOnly}</p>
      ) : (
        <p className="text-xs text-muted-foreground">{a.noBulk}</p>
      )}
      {data.rows.length > 0 ? (
        // Расшифровка сокращений отметок — только когда кнопки показывают сокращения (узкая колонка).
        <dl
          className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-xs @xl:hidden"
          aria-label={a.legend}
          data-testid="attendance-legend"
        >
          {ATTENDANCE_STATUSES.map((s) => (
            <div key={s} className="flex gap-1">
              <dt className="font-semibold">{ATTENDANCE_STATUS_SHORT[s]}</dt>
              <dd className="text-muted-foreground">— {ATTENDANCE_STATUS_LABELS[s]}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {data.rows.length === 0 ? (
        <EmptyState title={a.noRoster} />
      ) : (
        <ul className="space-y-2">
          {data.rows.map((row) => {
            const med = row.medical.status;
            const warn = med === 'NONE' || med === 'SUSPENDED';
            return (
              <li
                key={row.child.id}
                className="surface space-y-2 p-3"
                data-testid="roster-row"
                data-child={row.child.fullName}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link
                      to={`/children/${row.child.id}`}
                      className="font-medium break-words hover:text-primary hover:underline"
                    >
                      {row.child.fullName}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {row.source === 'TRIAL'
                        ? a.trial
                        : row.services.map((s) => s.tariffName).join(', ') || '—'}
                    </span>
                    {/* Время ребёнка внутри занятия группы (Замечания 30.11.2026, 1.4). */}
                    {row.childTime ? (
                      <span
                        className="mt-0.5 inline-block rounded-md bg-accent px-1.5 py-0.5 text-xs font-medium tabular-nums"
                        data-testid="roster-child-time"
                      >
                        {a.childTime(
                          clockOf(row.childTime.startMinute),
                          row.childTime.durationMinutes,
                        )}
                      </span>
                    ) : null}
                    {warn || med === 'EXPIRING' ? (
                      <span
                        className={cn(
                          'mt-1 inline-flex items-center gap-1 text-xs',
                          warn ? 'text-rose-700' : 'text-amber-700',
                        )}
                        data-testid="medical-warning"
                      >
                        <HeartPulse className="size-3.5" aria-hidden />
                        {med === 'SUSPENDED'
                          ? a.medicalSuspended
                          : med === 'EXPIRING'
                            ? a.medicalExpiring
                            : a.medicalWarning}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1">
                    {row.trial ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setFeedbackFor(row.trial!.bookingId)}
                        aria-label={`${a.feedback}: ${row.child.fullName}`}
                        data-testid="feedback-indicator"
                      >
                        <FeedbackIcon value={row.trial.feedback} />
                      </Button>
                    ) : null}
                    {data.canMark && row.mark ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => {
                          setCommentFor(row);
                          setComment(row.mark?.comment ?? '');
                        }}
                        aria-label={`${m.comment}: ${row.child.fullName}`}
                      >
                        <MessageSquare aria-hidden />
                      </Button>
                    ) : null}
                    {row.mark?.changes ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setHistoryFor(row)}
                        aria-label={`${m.history}: ${row.child.fullName}`}
                      >
                        <History aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div
                  className="grid grid-cols-5 gap-1"
                  role="radiogroup"
                  aria-label={`${a.mark}: ${row.child.fullName}`}
                >
                  {ATTENDANCE_STATUSES.map((s) => {
                    const active = row.mark?.status === s;
                    return (
                      <button
                        key={s}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={ATTENDANCE_STATUS_LABELS[s]}
                        title={ATTENDANCE_STATUS_LABELS[s]}
                        disabled={!data.canMark || mark.isPending}
                        onClick={() => choose(row, s)}
                        className={cn(
                          'min-h-11 rounded-md border px-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60',
                          active ? ACTIVE[s] : 'bg-background hover:bg-muted',
                        )}
                      >
                        <span className="@xl:hidden">{ATTENDANCE_STATUS_SHORT[s]}</span>
                        <span className="hidden leading-tight @xl:inline">
                          {ATTENDANCE_STATUS_LABELS[s]}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {row.mark ? (
                  <p className="text-[11px] text-muted-foreground">
                    {row.mark.markedBy ?? '—'} · {formatDateTime(row.mark.updatedAt)}
                    {row.mark.comment ? ` · ${row.mark.comment}` : ''}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">{a.notMarked}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={pending !== null} onOpenChange={(o) => !o && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{a.reasonTitle}</DialogTitle>
            <DialogDescription>
              {pending
                ? `${pending.row.child.fullName}: ${ATTENDANCE_STATUS_LABELS[pending.row.mark!.status]} → ${ATTENDANCE_STATUS_LABELS[pending.status]}. ${a.reasonHint}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="mark-reason">{m.reason}</Label>
            <Textarea id="mark-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              {m.cancel}
            </Button>
            <Button
              disabled={!reason.trim() || mark.isPending}
              onClick={() => pending && mark.mutate({ ...pending, reason })}
              data-testid="mark-reason-submit"
            >
              {m.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={commentFor !== null} onOpenChange={(o) => !o && setCommentFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{m.comment}</DialogTitle>
            <DialogDescription>{commentFor?.child.fullName}</DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label={m.comment}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="space-y-1.5">
            <Label htmlFor="comment-reason">{m.reason}</Label>
            <Textarea
              id="comment-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={!reason.trim() || mark.isPending}
              onClick={() =>
                commentFor?.mark &&
                mark.mutate({
                  row: commentFor,
                  status: commentFor.mark.status,
                  comment: comment.trim() || null,
                  reason,
                })
              }
            >
              {m.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MarkHistoryDialog lessonId={lessonId} row={historyFor} onClose={() => setHistoryFor(null)} />
      <TrialFeedbackDialog
        bookingId={feedbackFor}
        onClose={() => {
          setFeedbackFor(null);
          void qc.invalidateQueries({ queryKey: ['attendance', 'roster', lessonId] });
        }}
      />
    </div>
  );
}

function MarkHistoryDialog({
  lessonId,
  row,
  onClose,
}: {
  lessonId: string;
  row: RosterRow | null;
  onClose: () => void;
}) {
  const m = useMessages().sch;
  const history = useQuery({
    queryKey: ['attendance', 'history', lessonId, row?.child.id],
    queryFn: () => attendanceApi.history({ lessonId, childId: row!.child.id }),
    enabled: row !== null,
  });
  return (
    <Dialog open={row !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.history}</DialogTitle>
          <DialogDescription>{row?.child.fullName}</DialogDescription>
        </DialogHeader>
        <ol className="max-h-80 space-y-2 overflow-y-auto text-sm" data-testid="mark-history">
          {(history.data ?? []).map((h) => (
            <li key={h.id} className="rounded-md border p-2">
              <span className="font-medium">
                {h.fromStatus ? ATTENDANCE_STATUS_LABELS[h.fromStatus] : '—'} →{' '}
                {ATTENDANCE_STATUS_LABELS[h.toStatus]}
              </span>
              <span className="block text-xs text-muted-foreground">
                {h.actor?.fullName ?? '—'} · {formatDateTime(h.createdAt)}
              </span>
              {h.reason ? <span className="block text-xs">{h.reason}</span> : null}
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
