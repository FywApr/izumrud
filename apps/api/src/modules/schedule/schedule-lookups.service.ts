import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ChildTrialItem,
  type GroupNextLesson,
  type TrialSlot,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import { dateOnly, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { RosterService } from './roster.service.js';
import { addDays, clock, daysBetween } from './schedule-time.js';

const MAX_SLOT_RANGE_DAYS = 31;
const NEXT_LESSON_HORIZON_DAYS = 60;

/**
 * Справочные выборки расписания для записи на пробное и оформления абонемента (Доработки
 * 17.12.2026: Р1, П3). Только чтение; праздничные дни справочника исключаются.
 */
@Injectable()
export class ScheduleLookupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roster: RosterService,
    private readonly policy: ChildrenAccessPolicy,
  ) {}

  private async holidayDates(organizationId: string, from: string, to: string) {
    const rows = await this.prisma.schoolHoliday.findMany({
      where: {
        organizationId,
        archivedAt: null,
        date: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
      },
      select: { date: true },
    });
    return new Set(rows.map((r) => dateOnly(r.date)));
  }

  /** Занятия группы, на которые можно записать на пробное: будущие, «Запланировано», не праздник. */
  async trialSlots(
    ctx: AccessContext,
    q: { branchId: string; from: string; to: string; groupId?: string },
  ): Promise<TrialSlot[]> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: q.branchId },
      select: { id: true, organizationId: true },
    });
    if (
      !branch ||
      !ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, {
        organizationId: branch.organizationId,
        branchId: branch.id,
      })
    )
      throw AppException.forbidden('Нет прав на запись на пробное в этом филиале');
    if (q.from > q.to) throw AppException.badRequest('Начало периода позже окончания');
    if (daysBetween(q.from, q.to) > MAX_SLOT_RANGE_DAYS)
      throw AppException.badRequest(`Период не может быть длиннее ${MAX_SLOT_RANGE_DAYS} дней`);
    const holidays = await this.holidayDates(branch.organizationId, q.from, q.to);
    const now = new Date();
    const lessons = await this.prisma.lesson.findMany({
      where: {
        branchId: branch.id,
        status: 'SCHEDULED',
        kind: { in: ['REGULAR', 'ADDITIONAL'] },
        groupId: q.groupId ? q.groupId : { not: null },
        group: { status: 'ACTIVE' },
        startsAt: { gt: now },
        date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) },
      },
      orderBy: { startsAt: 'asc' },
      take: 600,
      include: {
        group: { select: { id: true, name: true, capacity: true } },
        coach: { select: { id: true, fullName: true } },
        hall: { select: { id: true, name: true } },
      },
    });
    const open = lessons.filter((l) => !holidays.has(dateOnly(l.date)));
    const expected = await this.roster.expected(this.prisma, open);
    return open.map((l) => {
      const occupied = expected.get(l.id)?.length ?? 0;
      const capacity = l.group?.capacity ?? 0;
      return {
        lessonId: l.id,
        date: dateOnly(l.date),
        startTime: clock(l.startMinute),
        endTime: clock(l.endMinute),
        startsAt: l.startsAt.toISOString(),
        group: { id: l.group!.id, name: l.group!.name },
        coach: l.coach,
        hall: l.hall,
        capacity,
        occupied,
        freeSeats: Math.max(0, capacity - occupied),
      };
    });
  }

  /** Следующее занятие группы начиная с даты `from` (по умолчанию сегодня) — подсказка даты начала. */
  async nextGroupLesson(
    ctx: AccessContext,
    groupId: string,
    from?: string,
  ): Promise<GroupNextLesson> {
    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true, organizationId: true, branchId: true },
    });
    const scope = group && { organizationId: group.organizationId, branchId: group.branchId };
    if (
      !group ||
      !scope ||
      ![
        PERMISSIONS.SERVICES_ENROLL,
        PERMISSIONS.SCHEDULE_READ,
        PERMISSIONS.GROUPS_READ,
        PERMISSIONS.TRIALS_MANAGE,
      ].some((p) => ctx.canAccess(p, scope))
    )
      throw AppException.notFound('Группа не найдена');
    const start = from ?? todayIso();
    const end = addDays(start, NEXT_LESSON_HORIZON_DAYS);
    const holidays = await this.holidayDates(group.organizationId, start, end);
    const lessons = await this.prisma.lesson.findMany({
      where: {
        groupId,
        status: 'SCHEDULED',
        kind: 'REGULAR',
        startsAt: { gt: new Date() },
        date: { gte: parseDateOnly(start), lte: parseDateOnly(end) },
      },
      orderBy: { startsAt: 'asc' },
      take: 30,
      select: {
        id: true,
        slotId: true,
        date: true,
        startMinute: true,
        endMinute: true,
        startsAt: true,
      },
    });
    const next = lessons.find((l) => !holidays.has(dateOnly(l.date)));
    return {
      groupId,
      lesson: next
        ? {
            lessonId: next.id,
            slotId: next.slotId,
            date: dateOnly(next.date),
            startTime: clock(next.startMinute),
            endTime: clock(next.endMinute),
            startsAt: next.startsAt.toISOString(),
          }
        : null,
    };
  }

  /** Пробные ребёнка (дата, группа, тренер, обратная связь) — выбор пробного при оформлении абонемента. */
  async childTrials(ctx: AccessContext, childId: string): Promise<ChildTrialItem[]> {
    await this.policy.assertChild(ctx, childId, PERMISSIONS.TRIALS_READ);
    const rows = await this.prisma.trialBooking.findMany({
      where: { childId },
      orderBy: { lesson: { startsAt: 'desc' } },
      take: 100,
      select: {
        id: true,
        status: true,
        attempt: true,
        organizationId: true,
        branchId: true,
        lesson: { select: { id: true, date: true, startsAt: true } },
        branch: { select: { id: true, name: true } },
        group: { select: { id: true, name: true } },
        coach: { select: { id: true, fullName: true } },
        feedback: {
          select: { comment: true, recommendations: true, version: true, createdAt: true },
        },
      },
    });
    return rows
      .filter((r) =>
        ctx.canAccess(PERMISSIONS.TRIALS_READ, {
          organizationId: r.organizationId,
          branchId: r.branchId,
        }),
      )
      .map((r) => ({
        bookingId: r.id,
        status: r.status,
        attempt: r.attempt,
        date: dateOnly(r.lesson.date),
        startsAt: r.lesson.startsAt.toISOString(),
        lessonId: r.lesson.id,
        branch: r.branch,
        group: r.group,
        coach: r.coach,
        feedback: r.feedback
          ? {
              comment: r.feedback.comment,
              recommendations: r.feedback.recommendations,
              version: r.feedback.version,
              createdAt: r.feedback.createdAt.toISOString(),
            }
          : null,
      }));
  }
}
