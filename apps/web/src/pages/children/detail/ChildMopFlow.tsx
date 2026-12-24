import { TRIAL_STATUS_LABELS, type ChildDetail, type ChildTrialItem } from '@izumrud/shared';
import { CalendarClock, CalendarPlus, FilePlus2, Loader2, UsersRound } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { fill } from '../lifecycle/lifecycle-utils';
import { PanelCard } from './ChildSidePanel';
import { enrollmentHref, useChildMopAbilities, useChildTrials } from './mop-hooks';

function trialDate(t: ChildTrialItem) {
  return formatDateTime(t.startsAt);
}

/** Блок «Пробные занятия» в карточке: дата, группа, тренер, обратная связь и «Оформить абонемент» (П3). */
export function ChildTrialsPanel({
  child,
  onBookTrial,
}: {
  child: ChildDetail;
  onBookTrial: () => void;
}) {
  const mop = useMessages().mop;
  const m = mop.trials;
  const { canBookTrial, canEnroll, canReadTrials } = useChildMopAbilities(child);
  const navigate = useNavigate();
  const trials = useChildTrials(child.id, canReadTrials);
  if (!canReadTrials) return null;

  return (
    <PanelCard
      icon={CalendarClock}
      title={m.title}
      action={
        canBookTrial ? (
          <Button size="sm" variant="outline" onClick={onBookTrial}>
            <CalendarPlus aria-hidden />
            {mop.actions.bookTrial}
          </Button>
        ) : undefined
      }
    >
      {trials.isLoading ? (
        <LoadingSkeleton variant="table" rows={2} />
      ) : trials.error ? (
        <ErrorState
          title={m.loadError}
          requestId={trials.error.requestId}
          onRetry={() => void trials.refetch()}
        />
      ) : (trials.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="child-trials-empty">
          {m.empty}
        </p>
      ) : (
        <ul className="divide-y divide-border/60" data-testid="child-trials">
          {(trials.data ?? []).map((t) => (
            <li
              key={t.bookingId}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
              data-testid="child-trial-row"
            >
              <div className="min-w-0 space-y-0.5 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="tabular-nums">{trialDate(t)}</span>
                  <StatusBadge
                    label={TRIAL_STATUS_LABELS[t.status]}
                    tone={
                      t.status === 'ATTENDED'
                        ? 'success'
                        : t.status === 'NO_SHOW'
                          ? 'danger'
                          : t.status === 'CANCELLED'
                            ? 'neutral'
                            : 'info'
                    }
                  />
                </p>
                <p className="text-muted-foreground">
                  {t.group?.name ?? m.noGroup} · {t.coach.fullName} · {t.branch.name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t.feedback ? t.feedback.comment : `${m.col.feedback}: ${m.noFeedback}`}
                </p>
              </div>
              {canEnroll ? (
                <Button
                  size="sm"
                  aria-label={fill(m.enrollFor, { date: trialDate(t) })}
                  onClick={() => void navigate(enrollmentHref(child, t.bookingId))}
                >
                  <FilePlus2 aria-hidden />
                  {m.enroll}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

/**
 * «Оформить абонемент» из шапки карточки: выбор пробного, из которого взять группу и тренера, либо
 * «Другая группа». Если пробных нет — переходит в форму сразу (лишний диалог не нужен).
 */
export function EnrollChooserDialog({
  child,
  open,
  onOpenChange,
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().mop.chooser;
  const navigate = useNavigate();
  const { canReadTrials } = useChildMopAbilities(child);
  const trials = useChildTrials(child.id, open && canReadTrials);
  const items = (trials.data ?? []).filter((t) => t.group !== null);
  const go = (trialId?: string) => {
    onOpenChange(false);
    void navigate(enrollmentHref(child, trialId));
  };
  // Пробных нет (или нет права их читать) — выбирать не из чего, сразу в форму.
  const nothingToChoose = open && (!canReadTrials || (trials.isSuccess && items.length === 0));
  useEffect(() => {
    if (nothingToChoose) {
      onOpenChange(false);
      void navigate(enrollmentHref(child));
    }
  }, [nothingToChoose, child, navigate, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{m.description}</DialogDescription>
        </DialogHeader>
        {trials.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {m.loading}
          </p>
        ) : (
          <ul className="space-y-2" data-testid="enroll-chooser">
            {items.map((t) => (
              <li key={t.bookingId}>
                <Button
                  variant="outline"
                  className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                  onClick={() => go(t.bookingId)}
                >
                  <CalendarClock aria-hidden />
                  {fill(m.pickTrial, { date: trialDate(t), group: t.group?.name ?? '' })}
                </Button>
              </li>
            ))}
            <li>
              <Button
                variant="outline"
                className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                onClick={() => go()}
              >
                <UsersRound aria-hidden />
                <span>
                  {m.other}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {m.otherHint}
                  </span>
                </span>
              </Button>
            </li>
          </ul>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {m.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Следующий шаг после создания ребёнка (К4): пробное, абонемент или просто карточка. */
export function NextStepDialog({
  child,
  open,
  onClose,
  onBookTrial,
  onEnroll,
}: {
  child: ChildDetail;
  open: boolean;
  onClose: () => void;
  onBookTrial: () => void;
  onEnroll: () => void;
}) {
  const m = useMessages().mop.next;
  const { canBookTrial, canEnroll } = useChildMopAbilities(child);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="next-step-dialog">
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>
            {child.fullName}. {m.description}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {canBookTrial ? (
            <Button onClick={onBookTrial} data-testid="next-trial">
              <CalendarPlus aria-hidden />
              {m.trial}
            </Button>
          ) : null}
          {canEnroll ? (
            <Button variant="outline" onClick={onEnroll} data-testid="next-enroll">
              <FilePlus2 aria-hidden />
              {m.enroll}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} data-testid="next-open">
            {m.open}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
