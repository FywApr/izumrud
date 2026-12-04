import type { LessonKind, LessonView, LessonStatus } from '@izumrud/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { dateOnly, fullName } from '../children-parents/shared/normalize.js';
import { clock, displayStatus } from './schedule-time.js';

export const LESSON_INCLUDE = {
  branch: { select: { id: true, name: true, timeZone: true, organizationId: true } },
  hall: { select: { id: true, name: true } },
  coach: { select: { id: true, fullName: true, userId: true } },
  group: { select: { id: true, name: true } },
  child: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  replacement: { select: { id: true } },
  transferRequests: { where: { status: 'PENDING' }, select: { id: true } },
  _count: {
    select: {
      marks: true,
      trialBookings: { where: { status: { not: 'CANCELLED' } } },
    },
  },
} satisfies Prisma.LessonInclude;

export type LessonRow = Prisma.LessonGetPayload<{ include: typeof LESSON_INCLUDE }>;

export function lessonTitle(row: {
  kind: string;
  title: string | null;
  group: { name: string } | null;
}): string {
  if (row.title) return row.title;
  if (row.group) return row.group.name;
  return (
    (
      {
        TRIAL: 'Пробное занятие',
        INDIVIDUAL: 'Индивидуальное занятие',
        ADDITIONAL: 'Дополнительное занятие',
        PROGRAM_STAGING: 'Постановка программы',
      } as Record<string, string>
    )[row.kind] ?? 'Занятие'
  );
}

export function toLessonView(
  row: LessonRow,
  expected: number | null = null,
  now = new Date(),
): LessonView {
  const started = row.startsAt <= now;
  return {
    id: row.id,
    kind: row.kind as LessonKind,
    status: row.status as LessonStatus,
    displayStatus: displayStatus(row.status as LessonStatus, row.endsAt, now),
    date: dateOnly(row.date),
    startTime: clock(row.startMinute),
    endTime: clock(row.endMinute),
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    branch: { id: row.branch.id, name: row.branch.name, timeZone: row.branch.timeZone },
    hall: row.hall,
    coach: { id: row.coach.id, fullName: row.coach.fullName },
    group: row.group,
    child: row.child ? { id: row.child.id, fullName: fullName(row.child) } : null,
    title: row.title ?? lessonTitle(row),
    origin: row.origin,
    originLessonId: row.originLessonId,
    replacementLessonId: row.replacement?.id ?? null,
    cancelKind: row.cancelKind,
    cancelReason: row.cancelReason,
    fromTemplate: row.slotId !== null,
    attendance:
      row.status === 'SCHEDULED' && started && expected !== null
        ? { marked: row._count.marks, expected }
        : null,
    trials: row._count.trialBookings,
    pendingTransfer: row.transferRequests.length > 0,
  };
}

/** Владелец занятия для проверок прав. */
export function owned(row: LessonRow) {
  return {
    organizationId: row.organizationId,
    branchId: row.branchId,
    coach: { userId: row.coach.userId },
  };
}
