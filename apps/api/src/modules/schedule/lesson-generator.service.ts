import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { lessonOverlapError } from './occupancy.service.js';
import { addDays, planLessons, todayIn, type TemplateSlot } from './schedule-time.js';

type Tx = Prisma.TransactionClient;

/** Горизонт формирования занятий по умолчанию, дней (ADR-037). */
export const DEFAULT_HORIZON_DAYS = 56;

const SLOT_SELECT = {
  id: true,
  groupId: true,
  branchId: true,
  hallId: true,
  coachId: true,
  dayOfWeek: true,
  startMinute: true,
  endMinute: true,
  effectiveFrom: true,
  effectiveTo: true,
  createdAt: true,
  group: { select: { organizationId: true } },
} satisfies Prisma.ScheduleSlotSelect;

type SlotRow = Prisma.ScheduleSlotGetPayload<{ select: typeof SLOT_SELECT }>;

function toTemplate(s: SlotRow): TemplateSlot {
  return {
    id: s.id,
    groupId: s.groupId,
    branchId: s.branchId,
    hallId: s.hallId,
    coachId: s.coachId,
    dayOfWeek: s.dayOfWeek,
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    effectiveFrom: dateOnly(s.effectiveFrom),
    effectiveTo: s.effectiveTo ? dateOnly(s.effectiveTo) : null,
    createdAt: s.createdAt,
  };
}

/**
 * Формирование конкретных занятий из регулярного шаблона (ТЗ 2.1.20, ADR-037).
 *  - занятия создаются на скользящий горизонт, не бесконечно;
 *  - уникальность (slot_id, date) + `skipDuplicates` — повторный запуск не дублирует занятия;
 *  - прошлое задним числом не формируется (`lessons_from` филиала и дата создания версии);
 *  - занятия на даты из справочника праздников создаются со статусом «Праздник» (ТЗ 2.2.1);
 *  - изменение шаблона удаляет только будущие нетронутые занятия старой версии: отметки,
 *    переносы, отмены, пробные и задачи сохраняются вместе с занятием.
 */
@Injectable()
export class LessonGeneratorService {
  private readonly logger = new Logger(LessonGeneratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  get horizonDays(): number {
    return this.config.get('SCHEDULE_HORIZON_DAYS') ?? DEFAULT_HORIZON_DAYS;
  }

  private async state(tx: Tx, branchId: string, now: Date) {
    const existing = await tx.scheduleGenerationState.findUnique({ where: { branchId } });
    if (existing) return existing;
    const branch = await tx.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { timeZone: true },
    });
    return tx.scheduleGenerationState.create({
      data: {
        branchId,
        lessonsFrom: now,
        generatedUntil: parseDateOnly(addDays(todayIn(branch.timeZone, now), -1)),
      },
    });
  }

  private async holidayDates(tx: Tx, organizationId: string, from: string, to: string) {
    const rows = await tx.schoolHoliday.findMany({
      where: {
        organizationId,
        archivedAt: null,
        date: { gte: parseDateOnly(from), lte: parseDateOnly(to) },
      },
      select: { date: true },
    });
    return new Set(rows.map((r) => dateOnly(r.date)));
  }

  private async insert(
    tx: Tx,
    slots: readonly SlotRow[],
    timeZone: string,
    from: string,
    to: string,
    floor: Date,
  ): Promise<number> {
    if (slots.length === 0 || from > to) return 0;
    const organizationId = slots[0]!.group.organizationId;
    const holidays = await this.holidayDates(tx, organizationId, from, to);
    const planned = planLessons(slots.map(toTemplate), from, to, timeZone, floor);
    if (planned.length === 0) return 0;
    try {
      const result = await tx.lesson.createMany({
        data: planned.map((p) => ({
          organizationId,
          branchId: p.branchId,
          hallId: p.hallId,
          coachId: p.coachId,
          groupId: p.groupId,
          slotId: p.slotId,
          kind: 'REGULAR' as const,
          status: holidays.has(p.date) ? ('HOLIDAY' as const) : ('SCHEDULED' as const),
          date: parseDateOnly(p.date),
          startMinute: p.startMinute,
          endMinute: p.endMinute,
          startsAt: p.startsAt,
          endsAt: p.endsAt,
        })),
        skipDuplicates: true,
      });
      return result.count;
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
  }

  /**
   * Занятия новых или изменённых версий шаблона группы — сразу, в транзакции изменения
   * (конфликт с разовым занятием отменяет всё изменение).
   */
  async generateForSlots(tx: Tx, slotIds: readonly string[], now = new Date()): Promise<number> {
    if (slotIds.length === 0) return 0;
    const slots = await tx.scheduleSlot.findMany({
      where: { id: { in: [...slotIds] }, archivedAt: null },
      select: SLOT_SELECT,
    });
    let count = 0;
    const byBranch = new Map<string, SlotRow[]>();
    for (const s of slots) byBranch.set(s.branchId, [...(byBranch.get(s.branchId) ?? []), s]);
    for (const [branchId, list] of byBranch) {
      const branch = await tx.branch.findUniqueOrThrow({
        where: { id: branchId },
        select: { timeZone: true },
      });
      const state = await this.state(tx, branchId, now);
      const today = todayIn(branch.timeZone, now);
      const generated = dateOnly(state.generatedUntil);
      const to = generated >= today ? generated : addDays(today, this.horizonDays);
      count += await this.insert(tx, list, branch.timeZone, today, to, state.lessonsFrom);
      if (to > generated)
        await tx.scheduleGenerationState.update({
          where: { branchId },
          data: { generatedUntil: parseDateOnly(to) },
        });
    }
    return count;
  }

  /** Плановое продление горизонта по всем филиалам (BullMQ, ежедневно). Идемпотентно. */
  async extendHorizon(now = new Date()): Promise<{ branches: number; lessons: number }> {
    const branches = await this.prisma.branch.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, timeZone: true },
    });
    let lessons = 0;
    for (const branch of branches) {
      const today = todayIn(branch.timeZone, now);
      const target = addDays(today, this.horizonDays);
      const groups = await this.prisma.group.findMany({
        where: { branchId: branch.id, status: 'ACTIVE', slots: { some: { archivedAt: null } } },
        select: { id: true },
      });
      // Группа — отдельная транзакция: конфликт одной группы не останавливает остальные.
      for (const group of groups) {
        try {
          lessons += await this.prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gen:${branch.id}`}, 0))`;
            const state = await this.state(tx, branch.id, now);
            const slots = await tx.scheduleSlot.findMany({
              where: { groupId: group.id, archivedAt: null },
              select: SLOT_SELECT,
            });
            return this.insert(tx, slots, branch.timeZone, today, target, state.lessonsFrom);
          });
        } catch (error) {
          this.logger.warn(
            { err: error, groupId: group.id },
            'Занятия группы не сформированы: конфликт расписания',
          );
        }
      }
      await this.prisma.$transaction(async (tx) => {
        const state = await this.state(tx, branch.id, now);
        if (dateOnly(state.generatedUntil) < target)
          await tx.scheduleGenerationState.update({
            where: { branchId: branch.id },
            data: { generatedUntil: parseDateOnly(target) },
          });
      });
    }
    if (lessons) this.logger.log(`Сформировано занятий: ${lessons}`);
    return { branches: branches.length, lessons };
  }

  /**
   * Новая версия шаблона: будущие занятия старой версии с даты `from`, к которым ничего не
   * привязано (нет отметок, исключений, пробных, задач, заявок), удаляются. Занятия с
   * исключениями остаются — исключения не исчезают (ТЗ 2.1.23).
   */
  async dropUntouchedFuture(tx: Tx, slotIds: readonly string[], from: string, now = new Date()) {
    if (slotIds.length === 0) return 0;
    const result = await tx.lesson.deleteMany({
      where: {
        slotId: { in: [...slotIds] },
        date: { gte: parseDateOnly(from) },
        status: 'SCHEDULED',
        startsAt: { gt: now },
        originLessonId: null,
        replacement: null,
        marks: { none: {} },
        trialBookings: { none: {} },
        tasks: { none: {} },
        transferRequests: { none: {} },
        events: { none: {} },
      },
    });
    return result.count;
  }

  /** Смена тренера или зала группы: будущие запланированные занятия шаблона следуют за группой. */
  async retargetFuture(
    tx: Tx,
    groupId: string,
    target: { coachId: string; hallId: string },
    now = new Date(),
  ) {
    try {
      const base = {
        groupId,
        slotId: { not: null },
        status: 'SCHEDULED' as const,
        startsAt: { gt: now },
      };
      // Занятия с действующей заменой тренера (ТЗ 2.3.5) сохраняют замещающего: меняется только зал.
      const substituted = { substitutions: { some: { status: { not: 'CANCELLED' as const } } } };
      const result = await tx.lesson.updateMany({
        where: { ...base, NOT: substituted },
        data: target,
      });
      await tx.lesson.updateMany({
        where: { ...base, ...substituted },
        data: { hallId: target.hallId },
      });
      return result.count;
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
  }

  /** Сформирован ли календарь филиала (для подсказки в календаре). */
  async generatedUntil(branchIds: readonly string[]): Promise<string | null> {
    const rows = await this.prisma.scheduleGenerationState.findMany({
      where: { branchId: { in: [...branchIds] } },
      select: { generatedUntil: true },
    });
    if (rows.length === 0) return null;
    return rows.map((r) => dateOnly(r.generatedUntil)).sort()[0] ?? null;
  }
}
