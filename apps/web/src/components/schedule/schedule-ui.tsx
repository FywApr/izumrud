import {
  ATTENDANCE_STATUS_LABELS,
  LESSON_KIND_LABELS,
  LESSON_STATUS_LABELS,
  type AttendanceStatus,
  type FeedbackIndicator,
  type LessonDisplayStatus,
  type LessonView,
  type ScheduleSlotView,
} from '@izumrud/shared';
import { AlertTriangle, CircleAlert, CircleCheck, Minus } from 'lucide-react';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import type { ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { cn } from '@/lib/utils';
import { clockOf } from './schedule-dates';

const LESSON_TONE: Record<LessonDisplayStatus, StatusTone> = {
  SCHEDULED: 'info',
  HELD: 'success',
  AWAITING_MARKS: 'warning',
  NO_ROSTER: 'neutral',
  CANCELLED: 'danger',
  HOLIDAY: 'warning',
  RESCHEDULED: 'neutral',
};

export function LessonStatusBadge({ status }: { status: LessonDisplayStatus }) {
  return <StatusBadge label={LESSON_STATUS_LABELS[status]} tone={LESSON_TONE[status]} />;
}

/**
 * Пояснение к вычисляемым статусам ПО1: «Проведено» ставится только когда отмечены все дети состава,
 * поэтому интерфейс не предлагает отметить занятие проведённым вручную.
 */
export function LessonStatusHint({
  lesson,
}: {
  lesson: Pick<LessonView, 'displayStatus' | 'attendance'>;
}) {
  const m = useMessages().sch.lesson;
  if (lesson.displayStatus === 'AWAITING_MARKS') {
    const a = lesson.attendance;
    return (
      <p className="text-xs text-muted-foreground" data-testid="lesson-status-hint">
        {m.awaitingMarksHint}
        {a ? ` (${a.marked}/${a.expected})` : ''}
      </p>
    );
  }
  if (lesson.displayStatus === 'NO_ROSTER')
    return (
      <p className="text-xs text-muted-foreground" data-testid="lesson-status-hint">
        {m.noRosterHint}
      </p>
    );
  return null;
}

export function LessonKindLabel({ lesson }: { lesson: Pick<LessonView, 'kind' | 'origin'> }) {
  return (
    <span className="text-xs text-muted-foreground">
      {LESSON_KIND_LABELS[lesson.kind]}
      {lesson.origin ? ` · ${lesson.origin === 'TRANSFER' ? 'перенос' : 'замена'}` : ''}
    </span>
  );
}

/** «Пн, Ср 16:00–17:30» — сводка регулярного расписания. */
export function SlotsSummary({
  slots,
  className,
}: {
  slots: ScheduleSlotView[];
  className?: string;
}) {
  const m = useMessages().sch;
  if (slots.length === 0) return <span className="text-muted-foreground">—</span>;
  const byTime = new Map<string, number[]>();
  for (const s of slots) {
    const key = `${clockOf(s.startMinute)}–${clockOf(s.endMinute)}`;
    byTime.set(key, [...(byTime.get(key) ?? []), s.dayOfWeek]);
  }
  return (
    <span className={cn('block', className)}>
      {[...byTime.entries()].map(([time, days]) => (
        <span key={time} className="block whitespace-nowrap">
          {days.map((d) => m.days[d]).join(', ')} {time}
        </span>
      ))}
    </span>
  );
}

const ATTENDANCE_TONE: Record<AttendanceStatus, StatusTone> = {
  PRESENT: 'success',
  ABSENT: 'danger',
  SICK: 'warning',
  VACATION: 'info',
  NOT_ADMITTED: 'neutral',
};

export function AttendanceBadge({ status }: { status: AttendanceStatus }) {
  return <StatusBadge label={ATTENDANCE_STATUS_LABELS[status]} tone={ATTENDANCE_TONE[status]} />;
}

/** Индикатор обратной связи после пробного (ТЗ 2.1.21): прочерк / галочка / восклицательный знак. */
export function FeedbackIcon({ value }: { value: FeedbackIndicator }) {
  const m = useMessages().sch.attendance;
  if (value === 'FILLED')
    return <CircleCheck className="size-5 text-emerald-600" aria-label={m.feedbackFilled} />;
  if (value === 'OVERDUE')
    return <CircleAlert className="size-5 text-rose-600" aria-label={m.feedbackOverdue} />;
  return <Minus className="size-5 text-muted-foreground" aria-label={m.feedbackNone} />;
}

/** Конфликты расписания из ответа 409: занятие, дата, время, зал, тренер, причина. */
export function ConflictList({ error }: { error: ApiError | null | undefined }) {
  const m = useMessages().sch;
  if (!error) return null;
  return (
    <div
      role="alert"
      className="space-y-1.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"
      data-testid="conflicts"
    >
      <p className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="size-4" aria-hidden />
        {error.conflicts?.length ? m.conflictsTitle : error.message}
      </p>
      {error.conflicts?.length ? (
        <ul className="space-y-1">
          {error.conflicts.map((c) => (
            <li key={c.id} className="break-words">
              <span className="font-medium">{c.label}</span>
              {c.description ? <span className="block text-rose-800">{c.description}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Warnings({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      {items.map((w) => (
        <li key={w} className="flex gap-1.5">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {w}
        </li>
      ))}
    </ul>
  );
}
