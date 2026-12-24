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

/**
 * То же, что `LESSON_INCLUDE`, но без `_count.marks`: относительный `_count` Prisma превращает в
 * агрегат по ВСЕЙ таблице `attendance_marks` (GROUP BY lesson_id), даже когда выбрано несколько занятий.
 * Для выборок занятий используйте `LESSON_LIST_INCLUDE` + `withMarkCounts`.
 */
export const LESSON_LIST_INCLUDE = {
  branch: LESSON_INCLUDE.branch,
  hall: LESSON_INCLUDE.hall,
  coach: LESSON_INCLUDE.coach,
  group: LESSON_INCLUDE.group,
  child: LESSON_INCLUDE.child,
  replacement: LESSON_INCLUDE.replacement,
  transferRequests: LESSON_INCLUDE.transferRequests,
  _count: { select: { trialBookings: LESSON_INCLUDE._count.select.trialBookings } },
} satisfies Prisma.LessonInclude;

export type LessonListRow = Prisma.LessonGetPayload<{ include: typeof LESSON_LIST_INCLUDE }>;

/** Число отметок по выбранным занятиям: один запрос по индексу `(lesson_id, child_id)` вместо агрегата по всей таблице. */
export async function withMarkCounts<T extends { id: string; _count: object }>(
  db: Pick<Prisma.TransactionClient, 'attendanceMark'>,
  rows: readonly T[],
): Promise<Array<T & { _count: T['_count'] & { marks: number } }>> {
  const counts = new Map<string, number>();
  if (rows.length) {
    const grouped = await db.attendanceMark.groupBy({
      by: ['lessonId'],
      where: { lessonId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    for (const g of grouped) counts.set(g.lessonId, g._count._all);
  }
  return rows.map((r) => ({ ...r, _count: { ...r._count, marks: counts.get(r.id) ?? 0 } }));
}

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

/**
 * Строка занятия для представления: `_count.marks` обязателен только если передан `expected` (счётчик
 * посещаемости) — для таких выборок используйте `withMarkCounts`.
 */
export type LessonViewRow = LessonListRow & { _count: { marks?: number } };

export function toLessonView(
  row: LessonViewRow,
  expected: number | null = null,
  now = new Date(),
): LessonView {
  const started = row.startsAt <= now;
  const attendance =
    row.status === 'SCHEDULED' && started && expected !== null
      ? { marked: row._count.marks ?? 0, expected }
      : null;
  return {
    id: row.id,
    kind: row.kind as LessonKind,
    status: row.status as LessonStatus,
    displayStatus: displayStatus(row.status as LessonStatus, row.endsAt, now, attendance),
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
    attendance,
    trials: row._count.trialBookings,
    pendingTransfer: row.transferRequests.length > 0,
  };
}

/** Владелец занятия для проверок прав. */
export function owned(
  row: Pick<LessonRow, 'organizationId' | 'branchId'> & { coach: { userId: string | null } },
) {
  return {
    organizationId: row.organizationId,
    branchId: row.branchId,
    coach: { userId: row.coach.userId },
  };
}
