import type { LessonDetail } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserRoundCog } from 'lucide-react';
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
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { substitutionsApi } from '@/shared/api/substitutions-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { FieldSelect } from './FieldSelect';
import { ConflictList } from './schedule-ui';
import { ConfirmationCell, SubstitutionActions, SubstitutionStatusBadge } from './substitution-ui';

/**
 * Замена тренера в карточке занятия (ТЗ 2.3.5): текущая замена, статус, подтверждения, действия
 * и история. Данные — только из API замен; действия определяет сервер (`actions`).
 */
export function LessonSubstitutionSection({ lesson }: { lesson: LessonDetail }) {
  const s = useMessages().subs;
  const { can } = useAuth();
  const [assignOpen, setAssignOpen] = useState(false);
  const allowed =
    can(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE) ||
    can(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE) ||
    can(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN);
  const list = useQuery({
    queryKey: ['substitutions', 'lesson', lesson.id],
    queryFn: async () =>
      (await substitutionsApi.list({ lessonId: lesson.id, pageSize: 100 })).items,
    enabled: allowed,
  });
  const current =
    list.data?.find((x) => x.status !== 'CANCELLED') ?? list.data?.find(() => true) ?? null;
  const detail = useQuery({
    queryKey: ['substitutions', 'detail', current?.id],
    queryFn: () => substitutionsApi.get(current!.id),
    enabled: current !== null,
  });
  if (!allowed) return null;
  const sub = detail.data ?? current;
  const canAssign =
    can(PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE) &&
    lesson.status === 'SCHEDULED' &&
    list.isSuccess &&
    (!current || current.status === 'CANCELLED');

  return (
    <section className="space-y-2" aria-label={s.section} data-testid="lesson-substitution">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{s.section}</h3>
        {canAssign ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAssignOpen(true)}
            data-testid="sub-assign"
          >
            <UserRoundCog aria-hidden />
            {s.assign}
          </Button>
        ) : null}
      </div>
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {s.loadError}{' '}
          <button type="button" className="underline" onClick={() => void list.refetch()}>
            {s.retry}
          </button>
        </p>
      ) : list.isPending ? (
        <p className="text-sm text-muted-foreground" aria-busy="true">
          …
        </p>
      ) : !sub ? (
        <p className="text-sm text-muted-foreground">{s.none}</p>
      ) : (
        <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid="sub-current">
          <div className="flex flex-wrap items-center gap-2">
            <SubstitutionStatusBadge status={sub.displayStatus} />
            <span className="font-medium">
              {sub.replacedCoach.fullName} → {sub.substituteCoach.fullName}
            </span>
          </div>
          <p className="break-words text-muted-foreground">{sub.basis}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{s.columns.substituteConfirmation}</dt>
            <dd>
              <ConfirmationCell value={sub.substituteConfirmation} />
            </dd>
            <dt className="text-muted-foreground">{s.columns.methodistConfirmation}</dt>
            <dd>
              <ConfirmationCell value={sub.methodistConfirmation} />
            </dd>
            {sub.status === 'CANCELLED' ? (
              <>
                <dt className="text-muted-foreground">{s.cancelledAt}</dt>
                <dd className="break-words">
                  {formatDateTime(sub.cancelledAt)}
                  {sub.cancelReason ? ` · ${sub.cancelReason}` : ''}
                </dd>
              </>
            ) : null}
          </dl>
          <SubstitutionActions sub={sub} />
          {detail.data ? (
            <div>
              <h4 className="mb-1 text-xs font-semibold">{s.history}</h4>
              {detail.data.events.length === 0 ? (
                <p className="text-xs text-muted-foreground">{s.noHistory}</p>
              ) : (
                <ol className="space-y-1 text-xs" data-testid="sub-history">
                  {detail.data.events.map((e) => (
                    <li key={e.id} className="rounded-md border p-2">
                      <span className="font-medium">{s.eventActions[e.action]}</span> ·{' '}
                      {e.actorName ?? 'Система'} · {formatDateTime(e.createdAt)}
                      {e.reason ? <span className="block break-words">{e.reason}</span> : null}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          ) : null}
        </div>
      )}
      <AssignSubstitutionDialog
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        lesson={lesson}
      />
    </section>
  );
}

function AssignSubstitutionDialog({
  open,
  onClose,
  lesson,
}: {
  open: boolean;
  onClose: () => void;
  lesson: LessonDetail;
}) {
  const s = useMessages().subs;
  const common = useMessages().sch;
  const qc = useQueryClient();
  const [coachId, setCoachId] = useState('');
  const [basis, setBasis] = useState('');
  const [requestKey] = useState(() => crypto.randomUUID());
  const coaches = useQuery({
    queryKey: ['coaches', lesson.branch.id],
    queryFn: () => catalogApi.coaches({ branchId: lesson.branch.id }),
    enabled: open,
  });
  const save = useMutation({
    mutationFn: () =>
      substitutionsApi.create(lesson.id, {
        substituteCoachId: coachId,
        basis: basis.trim(),
        requestKey,
      }),
    onSuccess: () => {
      toast.success(s.created);
      void qc.invalidateQueries({ queryKey: ['substitutions'] });
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      setBasis('');
      setCoachId('');
      onClose();
    },
  });
  const options = (coaches.data ?? [])
    .filter((c) => c.id !== lesson.coach.id)
    .map((c) => ({ value: c.id, label: c.fullName }));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{s.assignTitle}</DialogTitle>
          <DialogDescription>
            {lesson.title} · {lesson.date} {lesson.startTime}–{lesson.endTime} ·{' '}
            {lesson.coach.fullName}
          </DialogDescription>
        </DialogHeader>
        <FieldSelect
          label={s.substituteCoach}
          value={coachId}
          onChange={setCoachId}
          options={options}
          placeholder={s.substitutePlaceholder}
        />
        <div className="space-y-1.5">
          <Label htmlFor="sub-basis">{s.basis}</Label>
          <Textarea
            id="sub-basis"
            value={basis}
            maxLength={500}
            placeholder={s.basisHint}
            onChange={(e) => setBasis(e.target.value)}
          />
        </div>
        <ConflictList error={save.error ? toApiError(save.error) : null} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {common.cancel}
          </Button>
          <Button
            disabled={!coachId || !basis.trim() || save.isPending}
            onClick={() => save.mutate()}
            data-testid="sub-assign-submit"
          >
            {s.assign}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
