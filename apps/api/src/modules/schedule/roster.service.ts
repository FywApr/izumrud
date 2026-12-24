import { Injectable } from '@nestjs/common';
import type { ChildMedicalSummary, LessonStatus } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { computeMedicalStatus } from '../children-parents/shared/medical.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { displayStatus } from './schedule-time.js';

type Db = Prisma.TransactionClient | PrismaService;

export interface RosterLesson {
  id: string;
  kind: string;
  groupId: string | null;
  childId: string | null;
  slotId: string | null;
  date: Date;
  originLessonId: string | null;
}

export interface RosterEntry {
  childId: string;
  source: 'SERVICE' | 'TRIAL' | 'INDIVIDUAL';
  serviceIds: string[];
  trialBookingId: string | null;
  /** Время ребёнка внутри занятия группы (Замечания 1.4); null — всё занятие. */
  childTime: { startMinute: number; endMinute: number } | null;
}

export interface ConditionRow {
  serviceId: string;
  groupId: string | null;
  validFrom: string;
  validTo: string | null;
  slotIds: string[];
  /** Время ребёнка по слотам (только слоты с заданным временем). */
  childTimes?: Record<string, { startMinute: number; endMinute: number }>;
  service: { childId: string; startDate: string; endedOn: string | null };
}

/**
 * Кто должен быть на занятии (ТЗ 2.1.21, 2.1.24) — чистая функция над загруженными данными:
 *  - занятие группы по шаблону: дети с версией условий услуги, действующей на дату занятия,
 *    и выбранным днём (слотом) этого занятия; до начала и после окончания услуги ребёнка нет;
 *  - перенос и замена: состав исходного занятия (его слот и дата);
 *  - дополнительное занятие группы: все дети с действующими услугами группы на дату;
 *  - индивидуальное: ребёнок занятия; пробное: записи на пробное.
 * Один ребёнок — одна строка, даже при нескольких услугах.
 */
export function rosterOf(
  lesson: RosterLesson,
  root: { slotId: string | null; date: string },
  conditions: readonly ConditionRow[],
  trials: readonly { id: string; childId: string }[],
): RosterEntry[] {
  const byChild = new Map<string, RosterEntry>();
  const add = (
    childId: string,
    source: RosterEntry['source'],
    serviceId: string | null,
    trialBookingId: string | null = null,
    childTime: RosterEntry['childTime'] = null,
  ) => {
    const entry: RosterEntry = byChild.get(childId) ?? {
      childId,
      source,
      serviceIds: [],
      trialBookingId: null,
      childTime: null,
    };
    if (childTime && !entry.childTime) entry.childTime = childTime;
    if (serviceId && !entry.serviceIds.includes(serviceId)) entry.serviceIds.push(serviceId);
    if (trialBookingId) entry.trialBookingId = trialBookingId;
    byChild.set(childId, entry);
  };
  const date = root.date;
  if (lesson.groupId && (lesson.kind === 'REGULAR' || lesson.kind === 'ADDITIONAL')) {
    for (const c of conditions) {
      if (c.groupId !== lesson.groupId) continue;
      if (c.validFrom > date || (c.validTo !== null && c.validTo < date)) continue;
      if (c.service.startDate > date) continue;
      if (c.service.endedOn !== null && c.service.endedOn < date) continue;
      if (lesson.kind === 'REGULAR' && root.slotId && !c.slotIds.includes(root.slotId)) continue;
      add(
        c.service.childId,
        'SERVICE',
        c.serviceId,
        null,
        (lesson.kind === 'REGULAR' && root.slotId ? c.childTimes?.[root.slotId] : undefined) ??
          null,
      );
    }
  }
  if (lesson.kind === 'INDIVIDUAL' && lesson.childId) add(lesson.childId, 'INDIVIDUAL', null);
  if (
    lesson.childId &&
    (lesson.kind === 'PROGRAM_STAGING' || lesson.kind === 'ADDITIONAL') &&
    !lesson.groupId
  )
    add(lesson.childId, 'INDIVIDUAL', null);
  for (const t of trials) if (!byChild.has(t.childId)) add(t.childId, 'TRIAL', null, t.id);
  for (const t of trials) {
    const e = byChild.get(t.childId);
    if (e && !e.trialBookingId) e.trialBookingId = t.id;
  }
  return [...byChild.values()];
}

@Injectable()
export class RosterService {
  constructor(readonly prisma: PrismaService) {}

  /** Исходное занятие цепочки переносов/замен: его слот и дата определяют состав. */
  private async roots(db: Db, lessons: readonly RosterLesson[]) {
    const roots = new Map<string, { slotId: string | null; date: string }>();
    let pending = lessons.filter((l) => l.originLessonId);
    for (const l of lessons)
      if (!l.originLessonId) roots.set(l.id, { slotId: l.slotId, date: dateOnly(l.date) });
    const parent = new Map(pending.map((l) => [l.id, l.originLessonId as string]));
    for (let depth = 0; pending.length && depth < 10; depth++) {
      const ids = [...new Set(pending.map((l) => parent.get(l.id) as string))];
      const rows = await db.lesson.findMany({
        where: { id: { in: ids } },
        select: { id: true, slotId: true, date: true, originLessonId: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r]));
      const next: RosterLesson[] = [];
      for (const l of pending) {
        const p = byId.get(parent.get(l.id) as string);
        if (!p) {
          roots.set(l.id, { slotId: l.slotId, date: dateOnly(l.date) });
        } else if (p.originLessonId) {
          parent.set(l.id, p.originLessonId);
          next.push(l);
        } else roots.set(l.id, { slotId: p.slotId, date: dateOnly(p.date) });
      }
      pending = next;
    }
    return roots;
  }

  /** Ожидаемые дети по занятиям (батчем). */
  async expected(db: Db, lessons: readonly RosterLesson[]): Promise<Map<string, RosterEntry[]>> {
    const result = new Map<string, RosterEntry[]>();
    if (lessons.length === 0) return result;
    const roots = await this.roots(db, lessons);
    const groupIds = [...new Set(lessons.map((l) => l.groupId).filter(Boolean))] as string[];
    const dates = [...roots.values()].map((r) => r.date).sort();
    const minDate = dates[0] as string;
    const maxDate = dates.at(-1) as string;
    const [conditionRows, trials] = await Promise.all([
      groupIds.length
        ? db.childServiceCondition.findMany({
            where: {
              groupId: { in: groupIds },
              validFrom: { lte: parseDateOnly(maxDate) },
              OR: [{ validTo: null }, { validTo: { gte: parseDateOnly(minDate) } }],
            },
            select: {
              serviceId: true,
              groupId: true,
              validFrom: true,
              validTo: true,
              slots: {
                select: { slotId: true, childStartMinute: true, childEndMinute: true },
              },
              service: { select: { childId: true, startDate: true, endedOn: true } },
            },
          })
        : Promise.resolve([]),
      db.trialBooking.findMany({
        where: { lessonId: { in: lessons.map((l) => l.id) }, status: { not: 'CANCELLED' } },
        select: { id: true, lessonId: true, childId: true },
      }),
    ]);
    const conditions: ConditionRow[] = conditionRows.map((c) => ({
      serviceId: c.serviceId,
      groupId: c.groupId,
      validFrom: dateOnly(c.validFrom),
      validTo: c.validTo ? dateOnly(c.validTo) : null,
      slotIds: c.slots.map((s) => s.slotId),
      childTimes: Object.fromEntries(
        c.slots
          .filter((s) => s.childStartMinute !== null && s.childEndMinute !== null)
          .map((s) => [
            s.slotId,
            { startMinute: s.childStartMinute as number, endMinute: s.childEndMinute as number },
          ]),
      ),
      service: {
        childId: c.service.childId,
        startDate: dateOnly(c.service.startDate),
        endedOn: c.service.endedOn ? dateOnly(c.service.endedOn) : null,
      },
    }));
    for (const l of lessons) {
      const root = roots.get(l.id) ?? { slotId: l.slotId, date: dateOnly(l.date) };
      result.set(
        l.id,
        rosterOf(
          l,
          root,
          conditions,
          trials.filter((t) => t.lessonId === l.id),
        ),
      );
    }
    return result;
  }

  /** Медицинский статус детей на дату — только предупреждение (ТЗ 2.1.28). */
  async medical(
    db: Db,
    childIds: readonly string[],
    date: string,
  ): Promise<Map<string, ChildMedicalSummary>> {
    const map = new Map<string, ChildMedicalSummary>();
    if (childIds.length === 0) return map;
    const [docs, suspensions] = await Promise.all([
      db.childDocument.findMany({
        where: {
          childId: { in: [...childIds] },
          documentType: 'MEDICAL_CERTIFICATE',
          status: 'ACTIVE',
        },
        select: { childId: true, validFrom: true, expiresAt: true, verificationStatus: true },
      }),
      db.childMedicalSuspension.findMany({
        where: { childId: { in: [...childIds] } },
        select: { childId: true, startsOn: true, endsOn: true, liftedAt: true },
      }),
    ]);
    for (const id of childIds)
      map.set(
        id,
        computeMedicalStatus(
          docs.filter((d) => d.childId === id),
          suspensions.filter((s) => s.childId === id),
          date,
        ),
      );
    return map;
  }

  /**
   * Занятия, «проведённые» по единому правилу ADR-088 (`displayStatus = HELD`: занятие прошло, состав не
   * пуст, отмечены все ожидаемые дети). Используют зарплата (оплата замен) и аналитика («проведено»).
   */
  async heldLessonIds(
    db: Db,
    lessonIds: readonly string[],
    now = new Date(),
  ): Promise<Set<string>> {
    if (lessonIds.length === 0) return new Set();
    const lessons = await db.lesson.findMany({
      where: { id: { in: [...lessonIds] } },
      select: {
        id: true,
        kind: true,
        groupId: true,
        childId: true,
        slotId: true,
        date: true,
        originLessonId: true,
        status: true,
        endsAt: true,
      },
    });
    const counts = await db.attendanceMark.groupBy({
      by: ['lessonId'],
      where: { lessonId: { in: lessons.map((l) => l.id) } },
      _count: { _all: true },
    });
    const marked = new Map(counts.map((c) => [c.lessonId, c._count._all]));
    const expected = await this.expected(db, lessons);
    return new Set(
      lessons
        .filter(
          (l) =>
            displayStatus(l.status as LessonStatus, l.endsAt, now, {
              marked: marked.get(l.id) ?? 0,
              expected: (expected.get(l.id) ?? []).length,
            }) === 'HELD',
        )
        .map((l) => l.id),
    );
  }
}
