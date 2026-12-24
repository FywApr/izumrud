import { DateField } from '@/components/common/DateField';
import {
  CANCEL_KIND_LABELS,
  LESSON_ORIGIN_LABELS,
  TRANSFER_REQUEST_STATUS_LABELS,
  type CancelKind,
  type LessonDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Ban, CalendarClock, PartyPopper, Repeat, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { catalogApi } from '@/shared/api/enrollments-api';
import { scheduleApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { AttendanceMarker } from './AttendanceMarker';
import { FieldSelect } from './FieldSelect';
import { LessonSubstitutionSection } from './LessonSubstitutionSection';
import { TrialBookDialog } from './TrialBookDialog';
import { ConflictList, LessonKindLabel, LessonStatusBadge, LessonStatusHint } from './schedule-ui';
import { ruDate } from './schedule-dates';

type MoveMode = 'reschedule' | 'replacement' | 'request';

const ACTION_LABELS: Record<string, string> = {
  created: 'Создано',
  cancelled: 'Отменено',
  'holiday.manual': 'Отмечено праздником',
  'holiday.applied': 'Праздник из справочника',
  'holiday.reverted': 'Праздник отменён',
  rescheduled: 'Перенесено',
  created_by_transfer: 'Создано переносом',
  replacement_scheduled: 'Назначена замена',
  created_as_replacement: 'Создано как замена',
  transfer_requested: 'Заявка на перенос',
  transfer_rejected: 'Заявка отклонена',
  trial_booked: 'Запись на пробное',
  trial_cancelled: 'Запись на пробное отменена',
  coach_substituted: 'Назначен замещающий тренер',
  coach_substitution_cancelled: 'Замена тренера отменена',
};
/** Неизвестный код события не показывается пользователю как есть. */
const UNKNOWN_ACTION_LABEL = 'Изменение занятия';

/**
 * Карточка занятия (ТЗ 2.1.20–2.1.23): подробности, дети и посещаемость, действия по правам
 * (отмена, праздник, перенос, замена, заявка тренера, решение методиста), история изменений.
 */
export function LessonSheet({
  lessonId,
  onClose,
  openRequest = false,
  openReschedule = false,
}: {
  lessonId: string | null;
  onClose: () => void;
  /** Сразу открыть форму «Запросить перенос» (вход тренера из «Мои занятия»). */
  openRequest?: boolean;
  /** Сразу открыть форму «Перенести» (для тех, кто переносит занятие напрямую). */
  openReschedule?: boolean;
}) {
  const m = useMessages().sch;
  const l = m.lesson;
  const qc = useQueryClient();
  const lesson = useQuery({
    queryKey: ['schedule', 'lesson', lessonId],
    queryFn: () => scheduleApi.lesson(lessonId!),
    enabled: lessonId !== null,
  });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [move, setMove] = useState<MoveMode | null>(null);
  const [trialOpen, setTrialOpen] = useState(false);
  const refresh = (data?: LessonDetail) => {
    if (data) qc.setQueryData(['schedule', 'lesson', data.id], data);
    void qc.invalidateQueries({ queryKey: ['schedule'] });
    void qc.invalidateQueries({ queryKey: ['attendance'] });
  };
  const d = lesson.data;
  const autoOpened = useRef<string | null>(null);
  useEffect(() => {
    if (
      openReschedule &&
      d?.abilities.manage &&
      d.status === 'SCHEDULED' &&
      autoOpened.current !== d.id
    ) {
      autoOpened.current = d.id;
      setMove('reschedule');
    }
    if (openRequest && d?.abilities.requestTransfer && autoOpened.current !== d.id) {
      autoOpened.current = d.id;
      setMove('request');
    }
  }, [openRequest, openReschedule, d]);
  const decide = useMutation({
    mutationFn: ({ id, approve, comment }: { id: string; approve: boolean; comment: string }) =>
      approve ? scheduleApi.approve(id, comment || undefined) : scheduleApi.reject(id, comment),
    onSuccess: (r) => {
      toast.success(r.status === 'APPROVED' ? l.approved : l.rejected);
      refresh();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const [decisionComment, setDecisionComment] = useState('');

  return (
    <Sheet open={lessonId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl" data-testid="lesson-sheet">
        <SheetHeader>
          <SheetTitle>{d?.title ?? l.title}</SheetTitle>
          <SheetDescription>
            {d ? `${ruDate(d.date)} · ${d.startTime}–${d.endTime} · ${d.branch.name}` : ''}
          </SheetDescription>
        </SheetHeader>
        {d ? (
          <div className="space-y-5 px-4 pb-6">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{l.status}</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <LessonStatusBadge status={d.displayStatus} />
                <LessonKindLabel lesson={d} />
                <span className="basis-full">
                  <LessonStatusHint lesson={d} />
                </span>
              </dd>
              <dt className="text-muted-foreground">{l.hall}</dt>
              <dd>{d.hall.name}</dd>
              <dt className="text-muted-foreground">{l.coach}</dt>
              <dd>{d.coach.fullName}</dd>
              {d.group ? (
                <>
                  <dt className="text-muted-foreground">{l.group}</dt>
                  <dd>{d.group.name}</dd>
                </>
              ) : null}
              {d.child ? (
                <>
                  <dt className="text-muted-foreground">{l.child}</dt>
                  <dd>{d.child.fullName}</dd>
                </>
              ) : null}
              {d.cancelKind ? (
                <>
                  <dt className="text-muted-foreground">{l.cancelKind}</dt>
                  <dd>
                    {CANCEL_KIND_LABELS[d.cancelKind]}
                    {d.cancelReason ? `: ${d.cancelReason}` : ''}
                  </dd>
                </>
              ) : null}
              {d.origin ? (
                <>
                  <dt className="text-muted-foreground">{l.origin}</dt>
                  <dd>
                    {LESSON_ORIGIN_LABELS[d.origin]} ·{' '}
                    <button
                      type="button"
                      className="text-primary underline"
                      onClick={() => {
                        onClose();
                        setTimeout(
                          () =>
                            window.dispatchEvent(
                              new CustomEvent('open-lesson', { detail: d.originLessonId }),
                            ),
                          0,
                        );
                      }}
                    >
                      {l.originOf}
                    </button>
                  </dd>
                </>
              ) : null}
              {d.replacementLessonId ? (
                <>
                  <dt className="text-muted-foreground">{l.origin}</dt>
                  <dd>
                    <button
                      type="button"
                      className="text-primary underline"
                      onClick={() => {
                        onClose();
                        setTimeout(
                          () =>
                            window.dispatchEvent(
                              new CustomEvent('open-lesson', { detail: d.replacementLessonId }),
                            ),
                          0,
                        );
                      }}
                    >
                      {l.replacement}
                    </button>
                  </dd>
                </>
              ) : null}
            </dl>

            <div className="flex flex-wrap gap-2" aria-label={l.actions}>
              {d.abilities.manage && d.status === 'SCHEDULED' ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setMove('reschedule')}>
                    <CalendarClock aria-hidden />
                    {l.reschedule}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCancelOpen(true)}>
                    <Ban aria-hidden />
                    {l.cancel}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setHolidayOpen(true)}>
                    <PartyPopper aria-hidden />
                    {l.holiday}
                  </Button>
                </>
              ) : null}
              {d.abilities.manage &&
              (d.status === 'CANCELLED' || d.status === 'HOLIDAY') &&
              !d.replacementLessonId ? (
                <Button size="sm" variant="outline" onClick={() => setMove('replacement')}>
                  <Repeat aria-hidden />
                  {l.replacementAction}
                </Button>
              ) : null}
              {d.abilities.requestTransfer ? (
                <Button size="sm" variant="outline" onClick={() => setMove('request')}>
                  <ArrowRightLeft aria-hidden />
                  {l.requestTransfer}
                </Button>
              ) : null}
              {d.abilities.bookTrial ? (
                <Button size="sm" variant="outline" onClick={() => setTrialOpen(true)}>
                  <UserPlus aria-hidden />
                  {l.bookTrial}
                </Button>
              ) : null}
            </div>
            {d.status === 'CANCELLED' || d.status === 'HOLIDAY' ? (
              <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">
                {d.financeNote}
                <br />
                {l.replacementDeadlines}
              </p>
            ) : null}

            {d.transferRequests.length ? (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{l.transferTitle}</h3>
                {d.transferRequests.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-lg border p-3 text-sm"
                    data-testid="transfer-request"
                  >
                    <p className="font-medium">
                      {l.proposed}: {ruDate(r.proposedDate)} {r.proposedStartTime}–
                      {r.proposedEndTime}
                      {r.proposedHall ? ` · ${r.proposedHall.name}` : ''}
                    </p>
                    <p className="text-muted-foreground">
                      {TRANSFER_REQUEST_STATUS_LABELS[r.status]} · {r.requestedBy?.fullName ?? '—'}{' '}
                      · {r.reason}
                    </p>
                    {r.decisionComment ? <p className="text-xs">{r.decisionComment}</p> : null}
                    {r.canDecide ? (
                      <div className="mt-2 space-y-2">
                        <Textarea
                          aria-label={l.decisionComment}
                          placeholder={l.decisionComment}
                          value={decisionComment}
                          onChange={(e) => setDecisionComment(e.target.value)}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            disabled={decide.isPending}
                            onClick={() =>
                              decide.mutate({ id: r.id, approve: true, comment: decisionComment })
                            }
                            data-testid="transfer-approve"
                          >
                            {l.approve}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={decide.isPending || !decisionComment.trim()}
                            onClick={() =>
                              decide.mutate({ id: r.id, approve: false, comment: decisionComment })
                            }
                          >
                            {l.reject}
                          </Button>
                        </div>
                        <ConflictList error={decide.error ? toApiError(decide.error) : null} />
                      </div>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null}

            <LessonSubstitutionSection lesson={d} />

            {d.status !== 'RESCHEDULED' ? (
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{l.roster}</h3>
                <AttendanceMarker lessonId={d.id} />
              </section>
            ) : null}

            <section className="space-y-2">
              <h3 className="text-sm font-semibold">{m.history}</h3>
              {d.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">{m.noHistory}</p>
              ) : (
                <ol className="space-y-1.5 text-xs" data-testid="lesson-history">
                  {d.events.map((e) => (
                    <li key={e.id} className="rounded-md border p-2">
                      <span className="font-medium">
                        {ACTION_LABELS[e.action] ?? UNKNOWN_ACTION_LABEL}
                      </span>{' '}
                      · {e.actor?.fullName ?? 'Система'} · {formatDateTime(e.createdAt)}
                      {e.reason ? <span className="block">{e.reason}</span> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        ) : null}

        {d ? (
          <>
            <CancelDialog
              open={cancelOpen}
              onClose={() => setCancelOpen(false)}
              holiday={false}
              lesson={d}
              onDone={refresh}
            />
            <CancelDialog
              open={holidayOpen}
              onClose={() => setHolidayOpen(false)}
              holiday
              lesson={d}
              onDone={refresh}
            />
            <MoveDialog mode={move} lesson={d} onClose={() => setMove(null)} onDone={refresh} />
            <TrialBookDialog
              open={trialOpen}
              onClose={() => setTrialOpen(false)}
              lesson={d}
              onDone={() => refresh()}
            />
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function CancelDialog({
  open,
  onClose,
  holiday,
  lesson,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  holiday: boolean;
  lesson: LessonDetail;
  onDone: (d: LessonDetail) => void;
}) {
  const m = useMessages().sch;
  const [kind, setKind] = useState<CancelKind>('SCHOOL');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      holiday
        ? scheduleApi.holiday(lesson.id, reason)
        : scheduleApi.cancel(lesson.id, { kind, reason }),
    onSuccess: (d) => {
      toast.success(holiday ? m.lesson.holidayDone : m.lesson.cancelled);
      onDone(d);
      setReason('');
      onClose();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{holiday ? m.lesson.holiday : m.lesson.cancel}</DialogTitle>
          <DialogDescription>{lesson.financeNote}</DialogDescription>
        </DialogHeader>
        {!holiday ? (
          <FieldSelect
            label={m.lesson.cancelKind}
            value={kind}
            onChange={(v) => setKind(v as CancelKind)}
            options={(['SCHOOL', 'OTHER'] as const).map((k) => ({
              value: k,
              label: CANCEL_KIND_LABELS[k],
            }))}
          />
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">{m.reason}</Label>
          <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.cancel}
          </Button>
          <Button
            disabled={!reason.trim() || save.isPending}
            onClick={() => save.mutate()}
            data-testid="cancel-submit"
          >
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({
  mode,
  lesson,
  onClose,
  onDone,
}: {
  mode: MoveMode | null;
  lesson: LessonDetail;
  onClose: () => void;
  onDone: (d?: LessonDetail) => void;
}) {
  const m = useMessages().sch;
  const l = m.lesson;
  const [date, setDate] = useState(lesson.date);
  const [start, setStart] = useState(lesson.startTime);
  const [end, setEnd] = useState(lesson.endTime);
  const [hallId, setHallId] = useState('__same__');
  const [reason, setReason] = useState('');
  const halls = useQuery({
    queryKey: ['halls', lesson.branch.id],
    queryFn: () => catalogApi.halls({ branchId: lesson.branch.id }),
    enabled: mode !== null && mode !== 'request',
  });
  const body = {
    date,
    startTime: start,
    endTime: end,
    hallId: hallId === '__same__' ? null : hallId,
    reason,
  };
  const save = useMutation({
    mutationFn: async () => {
      if (mode === 'reschedule') return scheduleApi.reschedule(lesson.id, body);
      if (mode === 'replacement') return scheduleApi.replacement(lesson.id, body);
      await scheduleApi.requestTransfer(lesson.id, body);
      return undefined;
    },
    onSuccess: (d) => {
      toast.success(
        mode === 'request' ? l.requestSent : mode === 'replacement' ? l.replacementDone : l.moved,
      );
      onDone(d);
      setReason('');
      onClose();
    },
  });
  const title =
    mode === 'replacement'
      ? l.replacementAction
      : mode === 'request'
        ? l.requestTransfer
        : l.reschedule;
  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {lesson.title} · {ruDate(lesson.date)} {lesson.startTime}–{lesson.endTime}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="move-date">{l.newDate}</Label>
            <DateField clearable id="move-date" value={date} onChange={setDate} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="move-start">{l.start}</Label>
            <Input
              id="move-start"
              type="time"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="move-end">{l.end}</Label>
            <Input id="move-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        {mode !== 'request' ? (
          <FieldSelect
            label={l.newHall}
            value={hallId}
            onChange={setHallId}
            options={[
              { value: '__same__', label: l.sameHall },
              ...(halls.data ?? [])
                .filter((h) => h.id !== lesson.hall.id)
                .map((h) => ({ value: h.id, label: h.name })),
            ]}
          />
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="move-reason">{m.reason}</Label>
          <Textarea id="move-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <ConflictList error={save.error ? (toApiError(save.error) as ApiError) : null} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.cancel}
          </Button>
          <Button
            disabled={!reason.trim() || save.isPending}
            onClick={() => save.mutate()}
            data-testid="move-submit"
          >
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
