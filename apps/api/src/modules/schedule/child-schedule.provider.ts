import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PERMISSIONS, type ChildNextLesson } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import type { AccessContext } from '../access-control/access-context.js';
import {
  ChildIntegrationsRegistry,
  type ChildScheduleProvider,
} from '../children-parents/shared/child-integrations.registry.js';
import { RosterService, type RosterLesson } from './roster.service.js';

/** Горизонт поиска занятий по услугам (дней) и число кандидатов на группу. */
const HORIZON_DAYS = 60;
const PER_GROUP = 8;

/**
 * «Ближайшее занятие» ребёнка (Доработки 17.12.2026, К5): ближайшее будущее пробное (запись BOOKED)
 * и ближайшее будущее занятие группы по действующей услуге — по реальным записям календаря, состав
 * определяет тот же `RosterService`, что и посещаемость. Занятия не в статусе «Запланировано»
 * (праздник, отмена, перенос) не учитываются. Видны только данные в области trials.read /
 * schedule.read пользователя.
 */
@Injectable()
export class ChildScheduleIntegration implements ChildScheduleProvider, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ChildIntegrationsRegistry,
    private readonly roster: RosterService,
  ) {}

  onModuleInit() {
    this.registry.registerSchedule(this);
  }

  async nextLessons(ctx: AccessContext, childIds: string[]) {
    const trialsScope = ctx.scopeFilter(PERMISSIONS.TRIALS_READ);
    const scheduleScope = ctx.scopeFilter(PERMISSIONS.SCHEDULE_READ);
    if (trialsScope.kind === 'none' && scheduleScope.kind === 'none') return null;
    const result = new Map<string, ChildNextLesson | null>(childIds.map((id) => [id, null]));
    if (childIds.length === 0) return result;
    const now = new Date();
    const consider = (childId: string, candidate: ChildNextLesson) => {
      const current = result.get(childId);
      if (!current || candidate.startsAt < current.startsAt) result.set(childId, candidate);
    };

    if (trialsScope.kind !== 'none') {
      const bookings = await this.prisma.trialBooking.findMany({
        where: {
          childId: { in: childIds },
          status: 'BOOKED',
          lesson: { status: 'SCHEDULED', startsAt: { gt: now } },
        },
        orderBy: { lesson: { startsAt: 'asc' } },
        take: childIds.length * 3,
        select: {
          childId: true,
          organizationId: true,
          branchId: true,
          lesson: { select: { id: true, startsAt: true } },
          group: { select: { id: true, name: true } },
          coach: { select: { id: true, fullName: true } },
          branch: { select: { id: true, name: true } },
        },
      });
      for (const b of bookings) {
        if (
          !ctx.canAccess(PERMISSIONS.TRIALS_READ, {
            organizationId: b.organizationId,
            branchId: b.branchId,
          })
        )
          continue;
        consider(b.childId, {
          startsAt: b.lesson.startsAt.toISOString(),
          title: 'Пробное занятие',
          kind: 'TRIAL',
          lessonId: b.lesson.id,
          group: b.group,
          coach: b.coach,
          branch: b.branch,
        });
      }
    }

    if (scheduleScope.kind !== 'none') {
      const horizon = new Date(now.getTime() + HORIZON_DAYS * 86_400_000);
      const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
      const services = await this.prisma.childService.findMany({
        where: {
          childId: { in: childIds },
          status: 'ACTIVE',
          groupId: { not: null },
          conditions: { some: { OR: [{ validTo: null }, { validTo: { gte: today } }] } },
        },
        select: { childId: true, groupId: true },
      });
      const groupIds = [...new Set(services.map((s) => s.groupId as string))];
      if (groupIds.length) {
        const candidates = await this.prisma.lesson.findMany({
          where: {
            groupId: { in: groupIds },
            status: 'SCHEDULED',
            kind: { in: ['REGULAR', 'ADDITIONAL'] },
            startsAt: { gt: now, lt: horizon },
          },
          orderBy: { startsAt: 'asc' },
          take: groupIds.length * PER_GROUP * 3,
          include: {
            group: { select: { id: true, name: true } },
            coach: { select: { id: true, fullName: true } },
            branch: { select: { id: true, name: true } },
          },
        });
        const perGroup = new Map<string, number>();
        const lessons = candidates.filter((l) => {
          const n = perGroup.get(l.groupId as string) ?? 0;
          if (n >= PER_GROUP) return false;
          perGroup.set(l.groupId as string, n + 1);
          return ctx.canAccess(PERMISSIONS.SCHEDULE_READ, {
            organizationId: l.organizationId,
            branchId: l.branchId,
          });
        });
        const rosters = await this.roster.expected(this.prisma, lessons as RosterLesson[]);
        const wanted = new Set(childIds);
        for (const lesson of lessons)
          for (const entry of rosters.get(lesson.id) ?? []) {
            if (entry.source !== 'SERVICE' || !wanted.has(entry.childId)) continue;
            consider(entry.childId, {
              startsAt: lesson.startsAt.toISOString(),
              title: lesson.group?.name ?? 'Занятие',
              kind: 'LESSON',
              lessonId: lesson.id,
              group: lesson.group,
              coach: lesson.coach,
              branch: lesson.branch,
            });
          }
      }
    }
    return result;
  }
}
