import { Injectable } from '@nestjs/common';
import type { ConflictView, LessonKind } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import {
  checkAvailability,
  clock,
  hallUsableOn,
  instantOf,
  isoDayOfWeek,
  type Availability,
} from './schedule-time.js';

type Db = Prisma.TransactionClient | PrismaService;

/** Интервал, для которого проверяется занятость. */
export interface OccupancyCandidate {
  branchId: string;
  hallId: string;
  coachId: string;
  date: string;
  startMinute: number;
  endMinute: number;
  startsAt: Date;
  endsAt: Date;
}

export interface OccupancyOptions {
  /** Занятия, которые не считаются конфликтом (само занятие, исходное при переносе). */
  excludeLessonIds?: readonly string[];
  /** Проверять доступность зала по графику (для новых и переносимых занятий). */
  checkHallAvailability?: boolean;
}

/**
 * Источник занятости залов арендой (ТЗ 2.1.22). Модуля «Аренда» и модели бронирований в системе
 * пока нет: источник возвращает пустой список, фиктивные аренды не создаются. Когда модуль появится,
 * реализация этого порта включит аренду в общую проверку без изменения остального кода.
 */
export abstract class RentalOccupancy {
  abstract busy(
    db: Db,
    hallIds: readonly string[],
    from: Date,
    to: Date,
  ): Promise<{ hallId: string; startsAt: Date; endsAt: Date; title: string }[]>;
  abstract readonly connected: boolean;
}

@Injectable()
export class NoRentalOccupancy extends RentalOccupancy {
  readonly connected = false;
  busy() {
    return Promise.resolve([]);
  }
}

export interface OccupancyResult {
  conflicts: ConflictView[];
  warnings: string[];
}

/**
 * Единая серверная проверка занятости зала и тренера (ТЗ 2.1.20, 2.1.22): регулярные занятия,
 * разовые (индивидуальные, дополнительные, постановки), пробные, будущие версии шаблона за
 * пределами сформированного календаря и аренда. Защита от гонок — транзакционные блокировки по
 * залу и тренеру и EXCLUDE-ограничения в БД (`lessons_*_overlap_excl`).
 */
@Injectable()
export class OccupancyService {
  constructor(
    readonly prisma: PrismaService,
    private readonly rental: RentalOccupancy,
  ) {}

  get rentalConnected() {
    return this.rental.connected;
  }

  /**
   * Сериализация операций над залами и тренерами до конца транзакции. Ключи сортируются —
   * две транзакции с одинаковыми ресурсами не блокируют друг друга взаимно.
   */
  async lock(tx: Prisma.TransactionClient, resources: { hallIds?: string[]; coachIds?: string[] }) {
    const keys = [
      ...(resources.hallIds ?? []).map((id) => `hall:${id}`),
      ...(resources.coachIds ?? []).map((id) => `coach:${id}`),
    ];
    for (const key of [...new Set(keys)].sort())
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  async check(
    db: Db,
    candidates: readonly OccupancyCandidate[],
    options: OccupancyOptions = {},
  ): Promise<OccupancyResult> {
    const conflicts: ConflictView[] = [];
    const warnings = new Set<string>();
    if (candidates.length === 0) return { conflicts, warnings: [] };
    const exclude = [...(options.excludeLessonIds ?? [])];

    const hallIds = [...new Set(candidates.map((c) => c.hallId))];
    const coachIds = [...new Set(candidates.map((c) => c.coachId))];
    const from = new Date(Math.min(...candidates.map((c) => c.startsAt.getTime())));
    const to = new Date(Math.max(...candidates.map((c) => c.endsAt.getTime())));

    // 1. Сформированные занятия календаря (регулярные, разовые, пробные, замены).
    const lessons = await db.lesson.findMany({
      where: {
        status: 'SCHEDULED',
        ...(exclude.length ? { id: { notIn: exclude } } : {}),
        OR: [{ hallId: { in: hallIds } }, { coachId: { in: coachIds } }],
        startsAt: { lt: to },
        endsAt: { gt: from },
      },
      include: {
        branch: { select: { name: true } },
        hall: { select: { name: true } },
        coach: { select: { fullName: true } },
        group: { select: { name: true } },
      },
    });
    for (const c of candidates)
      for (const l of lessons) {
        if (!(l.startsAt < c.endsAt && c.startsAt < l.endsAt)) continue;
        const resource = l.hallId === c.hallId ? 'HALL' : l.coachId === c.coachId ? 'COACH' : null;
        if (!resource) continue;
        conflicts.push({
          source: 'LESSON',
          resource,
          lessonId: l.id,
          kind: l.kind as LessonKind,
          date: dateOnly(l.date),
          startTime: clock(l.startMinute),
          endTime: clock(l.endMinute),
          branch: l.branch.name,
          hall: l.hall.name,
          coach: l.coach.fullName,
          group: l.group?.name ?? null,
          reason:
            resource === 'HALL'
              ? `Зал «${l.hall.name}» занят: ${l.group?.name ?? 'занятие'}`
              : `Тренер ${l.coach.fullName} ведёт занятие в зале «${l.hall.name}» (${l.branch.name})`,
        });
      }

    // 2. Шаблон за пределами сформированного календаря (будущие даты после горизонта).
    const dates = [...new Set(candidates.map((c) => c.date))];
    const slots = await db.scheduleSlot.findMany({
      where: {
        archivedAt: null,
        group: { status: 'ACTIVE' },
        OR: [{ hallId: { in: hallIds } }, { coachId: { in: coachIds } }],
        dayOfWeek: { in: [...new Set(dates.map(isoDayOfWeek))] },
      },
      include: {
        group: { select: { name: true } },
        hall: { select: { name: true } },
        coach: { select: { fullName: true } },
      },
    });
    if (slots.length) {
      const branchIds = [...new Set(slots.map((s) => s.branchId))];
      const [states, branches] = await Promise.all([
        db.scheduleGenerationState.findMany({ where: { branchId: { in: branchIds } } }),
        db.branch.findMany({
          where: { id: { in: branchIds } },
          select: { id: true, name: true, timeZone: true },
        }),
      ]);
      const until = new Map(states.map((s) => [s.branchId, dateOnly(s.generatedUntil)]));
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      for (const c of candidates)
        for (const s of slots) {
          const generated = until.get(s.branchId);
          // В пределах сформированного календаря занятость берётся из занятий (п. 1):
          // отменённые и перенесённые занятия шаблона зал не занимают.
          if (generated && c.date <= generated) continue;
          if (s.dayOfWeek !== isoDayOfWeek(c.date)) continue;
          if (dateOnly(s.effectiveFrom) > c.date) continue;
          if (s.effectiveTo && dateOnly(s.effectiveTo) < c.date) continue;
          const branch = branchOf.get(s.branchId);
          if (!branch) continue;
          const sStart = instantOf(c.date, s.startMinute, branch.timeZone);
          const sEnd = instantOf(c.date, s.endMinute, branch.timeZone);
          if (!(sStart < c.endsAt && c.startsAt < sEnd)) continue;
          const resource =
            s.hallId === c.hallId ? 'HALL' : s.coachId === c.coachId ? 'COACH' : null;
          if (!resource) continue;
          conflicts.push({
            source: 'TEMPLATE',
            resource,
            lessonId: null,
            kind: 'REGULAR',
            date: c.date,
            startTime: clock(s.startMinute),
            endTime: clock(s.endMinute),
            branch: branch.name,
            hall: s.hall.name,
            coach: s.coach.fullName,
            group: s.group.name,
            reason:
              resource === 'HALL'
                ? `Регулярное занятие группы «${s.group.name}» в этом зале`
                : `Тренер ведёт группу «${s.group.name}» по регулярному расписанию`,
          });
        }
    }

    // 3. Аренда залов (источник пока не подключён — см. RentalOccupancy).
    const rentals = await this.rental.busy(db, hallIds, from, to);
    for (const c of candidates)
      for (const r of rentals)
        if (r.hallId === c.hallId && r.startsAt < c.endsAt && c.startsAt < r.endsAt)
          conflicts.push({
            source: 'RENTAL',
            resource: 'HALL',
            lessonId: null,
            kind: null,
            date: c.date,
            startTime: clock(c.startMinute),
            endTime: clock(c.endMinute),
            branch: '',
            hall: '',
            coach: '',
            group: null,
            reason: `Зал арендован: ${r.title}`,
          });

    // 4. Доступность зала: период использования и график из характеристики филиала.
    if (options.checkHallAvailability) {
      const halls = await db.hall.findMany({ where: { id: { in: hallIds } } });
      const byId = new Map(halls.map((h) => [h.id, h]));
      for (const c of candidates) {
        const hall = byId.get(c.hallId);
        if (!hall) continue;
        const period = {
          usedFrom: hall.usedFrom ? dateOnly(hall.usedFrom) : null,
          usedTo: hall.usedTo ? dateOnly(hall.usedTo) : null,
          status: hall.status,
        };
        if (!hallUsableOn(period, c.date))
          conflicts.push(this.hallConflict(c, hall.name, 'Зал не используется в эту дату'));
        const av = checkAvailability(
          hall.availability as Availability,
          isoDayOfWeek(c.date),
          c.startMinute,
          c.endMinute,
        );
        if (av.status === 'OUTSIDE') conflicts.push(this.hallConflict(c, hall.name, av.reason));
        if (av.status === 'UNKNOWN')
          warnings.add(
            `У зала «${hall.name}» не задан график доступности: доступность времени не подтверждена`,
          );
      }
    }
    return { conflicts: dedupe(conflicts), warnings: [...warnings] };
  }

  private hallConflict(c: OccupancyCandidate, hall: string, reason: string): ConflictView {
    return {
      source: 'LESSON',
      resource: 'HALL',
      lessonId: null,
      kind: null,
      date: c.date,
      startTime: clock(c.startMinute),
      endTime: clock(c.endMinute),
      branch: '',
      hall,
      coach: '',
      group: null,
      reason,
    };
  }

  /** Проверка + ошибка 409 со списком конфликтов. */
  async assertFree(db: Db, candidates: readonly OccupancyCandidate[], options?: OccupancyOptions) {
    const result = await this.check(db, candidates, options);
    if (result.conflicts.length) throw conflictError(result.conflicts);
    return result;
  }

  /**
   * Новая версия шаблона против уже существующих разовых и сформированных занятий на будущие даты
   * (в том числе за пределами горизонта). Пересечения шаблонов между собой запрещает EXCLUDE слотов.
   */
  async templateConflicts(
    db: Db,
    slot: {
      hallId: string;
      coachId: string;
      dayOfWeek: number;
      startMinute: number;
      endMinute: number;
      from: string;
    },
    excludeGroupId?: string,
  ): Promise<ConflictView[]> {
    const rows = await db.lesson.findMany({
      where: {
        status: 'SCHEDULED',
        date: { gte: parseDateOnly(slot.from) },
        startMinute: { lt: slot.endMinute },
        endMinute: { gt: slot.startMinute },
        OR: [{ hallId: slot.hallId }, { coachId: slot.coachId }],
        ...(excludeGroupId ? { NOT: { groupId: excludeGroupId, slotId: { not: null } } } : {}),
      },
      include: {
        branch: { select: { name: true } },
        hall: { select: { name: true } },
        coach: { select: { fullName: true } },
        group: { select: { name: true } },
      },
      orderBy: { startsAt: 'asc' },
      take: 200,
    });
    return rows
      .filter((l) => isoDayOfWeek(dateOnly(l.date)) === slot.dayOfWeek)
      .map((l) => ({
        source: 'LESSON' as const,
        resource: l.hallId === slot.hallId ? ('HALL' as const) : ('COACH' as const),
        lessonId: l.id,
        kind: l.kind as LessonKind,
        date: dateOnly(l.date),
        startTime: clock(l.startMinute),
        endTime: clock(l.endMinute),
        branch: l.branch.name,
        hall: l.hall.name,
        coach: l.coach.fullName,
        group: l.group?.name ?? null,
        reason:
          l.hallId === slot.hallId
            ? `Зал занят: ${l.group?.name ?? 'разовое занятие'} ${dateOnly(l.date)}`
            : `Тренер занят: ${l.group?.name ?? 'разовое занятие'} ${dateOnly(l.date)}`,
      }));
  }
}

/** 409 со списком конфликтов: занятие, дата, время, зал, тренер, причина (ТЗ 2.1.22). */
export function conflictError(conflicts: readonly ConflictView[]): AppException {
  return AppException.conflict(
    'Время занято: найдены конфликты расписания',
    conflicts.map((c, i) => ({
      id: c.lessonId ?? `${c.source}:${c.date}:${c.startTime}:${i}`,
      label: [
        `${c.date} ${c.startTime}–${c.endTime}`,
        c.group,
        c.hall && `зал «${c.hall}»`,
        c.coach && `тренер ${c.coach}`,
        c.branch,
      ]
        .filter(Boolean)
        .join(' · '),
      description: c.reason,
    })),
  );
}

function dedupe(list: ConflictView[]): ConflictView[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    const key = `${c.source}:${c.resource}:${c.lessonId ?? ''}:${c.date}:${c.startTime}:${c.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Нарушение EXCLUDE-ограничений занятий (гонка или обход проверки) → понятная ошибка 409. */
export function lessonOverlapError(error: unknown): AppException | null {
  const text = String((error as { message?: string })?.message ?? error);
  if (text.includes('lessons_hall_overlap_excl'))
    return AppException.conflict('Зал уже занят в это время (одновременное изменение расписания)');
  if (text.includes('lessons_coach_overlap_excl'))
    return AppException.conflict(
      'Тренер уже занят в это время (одновременное изменение расписания)',
    );
  return null;
}
