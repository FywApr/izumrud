import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ConflictCheckResult,
  type HallCard,
  type HolidayView,
  type LessonDetail,
  type LessonView,
  type ScheduleResponse,
  type TransferRequestView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import { LessonGeneratorService } from './lesson-generator.service.js';
import {
  LESSON_LIST_INCLUDE,
  lessonTitle,
  owned,
  toLessonView,
  withMarkCounts,
  type LessonListRow,
  type LessonRow,
} from './lesson-view.js';
import {
  OccupancyService,
  lessonOverlapError,
  type OccupancyCandidate,
} from './occupancy.service.js';
import { RosterService } from './roster.service.js';
import { ScheduleAccess } from './schedule-access.js';
import { parentIdsOf, recordOutbox } from './schedule-support.js';
import {
  MAX_RANGE_DAYS,
  addDays,
  checkAvailability,
  clock,
  daysBetween,
  instantOf,
  isoDayOfWeek,
  todayIn,
  toMinute,
  type Availability,
} from './schedule-time.js';
import type {
  CancelLessonDto,
  ConflictCheckDto,
  HolidayDto,
  HolidayQueryDto,
  OneOffLessonDto,
  ReasonDto,
  RescheduleDto,
  ScheduleQueryDto,
} from './schedule.dto.js';

type Tx = Prisma.TransactionClient;

const FINANCE_NOTE =
  'Отмена по вине школы и праздник не уменьшают месячное начисление и не запускают перерасчёт (ТЗ 2.1.23). Финансовые операции выполняет модуль «Финансы» (не подключён).';

export const person = { select: { id: true, fullName: true } } as const;

export const TRANSFER_INCLUDE = {
  lesson: {
    include: { group: { select: { name: true } }, branch: { select: { id: true, name: true } } },
  },
  requestedBy: person,
  decidedBy: person,
} satisfies Prisma.LessonTransferRequestInclude;

export type TransferRow = Prisma.LessonTransferRequestGetPayload<{
  include: typeof TRANSFER_INCLUDE;
}>;

export function toTransferView(
  row: TransferRow,
  halls: ReadonlyMap<string, string>,
  canDecide: boolean,
): TransferRequestView {
  return {
    id: row.id,
    lessonId: row.lessonId,
    lesson: {
      date: dateOnly(row.lesson.date),
      startTime: clock(row.lesson.startMinute),
      endTime: clock(row.lesson.endMinute),
      title: lessonTitle(row.lesson),
    },
    branch: row.lesson.branch,
    proposedDate: dateOnly(row.proposedDate),
    proposedStartTime: clock(row.proposedStartMinute),
    proposedEndTime: clock(row.proposedEndMinute),
    proposedHall: row.proposedHallId
      ? { id: row.proposedHallId, name: halls.get(row.proposedHallId) ?? '' }
      : null,
    reason: row.reason,
    status: row.status,
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionComment: row.decisionComment,
    resultLessonId: row.resultLessonId,
    createdAt: row.createdAt.toISOString(),
    canDecide: canDecide && row.status === 'PENDING',
  };
}

export interface MoveTarget {
  date: string;
  startTime: string;
  endTime: string;
  hallId?: string | null;
  reason: string;
}

/**
 * Календарь занятий и исключения (ТЗ 2.1.20–2.1.23): регулярные занятия из шаблона, разовые
 * занятия, переносы, отмены, праздники и заменяющие занятия. Регулярный шаблон при этом не
 * меняется. Все изменения — с историей занятия, аудитом и проверкой занятости на сервере.
 */
@Injectable()
export class LessonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly occupancy: OccupancyService,
    private readonly generator: LessonGeneratorService,
    private readonly roster: RosterService,
    private readonly notifications: NotificationsService,
    private readonly systemTasks: SystemTasksService,
  ) {}

  // ---------------------------------------------------------------------------
  // Чтение
  // ---------------------------------------------------------------------------
  async loadReadable(ctx: AccessContext, id: string, db: Tx | PrismaService = this.prisma) {
    const found = await db.lesson.findUnique({ where: { id }, include: LESSON_LIST_INCLUDE });
    if (!found || !ScheduleAccess.canReadLesson(ctx, owned(found)))
      throw AppException.notFound('Занятие не найдено');
    const [row] = await withMarkCounts(db, [found]);
    return row!;
  }

  /**
   * Представления занятий с отметками (для списков, где счётчики не загружены): статус «Проведено»
   * вычисляется по отметкам и составу (ADR-088), а не только по времени.
   */
  async viewsWithAttendance(
    rows: readonly LessonListRow[],
    now = new Date(),
  ): Promise<Map<string, LessonView>> {
    const withMarks = await withMarkCounts(this.prisma, rows);
    const expected = await this.roster.expected(
      this.prisma,
      withMarks.filter((r) => r.status === 'SCHEDULED' && r.startsAt <= now),
    );
    return new Map(
      withMarks.map((r) => [r.id, toLessonView(r, expected.get(r.id)?.length ?? null, now)]),
    );
  }

  private assertRange(from: string, to: string) {
    if (from > to) throw AppException.badRequest('Начало периода позже окончания');
    if (daysBetween(from, to) > MAX_RANGE_DAYS)
      throw AppException.badRequest(`Период не может быть длиннее ${MAX_RANGE_DAYS} дней`);
  }

  async calendar(ctx: AccessContext, q: ScheduleQueryDto): Promise<ScheduleResponse> {
    this.assertRange(q.from, q.to);
    const scope = ScheduleAccess.ownedWhere(
      ctx,
      PERMISSIONS.SCHEDULE_READ,
      PERMISSIONS.SCHEDULE_READ_OWN,
    );
    if (!scope) throw AppException.forbidden();
    const LIMIT = 2000;
    const rows = await withMarkCounts(
      this.prisma,
      await this.prisma.lesson.findMany({
        where: {
          AND: [
            scope,
            { date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) } },
            q.branchId ? { branchId: q.branchId } : {},
            q.hallId ? { hallId: q.hallId } : {},
            q.coachId ? { coachId: q.coachId } : {},
            q.groupId ? { groupId: q.groupId } : {},
            q.kind ? { kind: q.kind } : {},
            q.status ? { status: q.status } : {},
            q.mine ? { coach: { userId: ctx.userId } } : {},
          ],
        },
        include: LESSON_LIST_INCLUDE,
        orderBy: [{ startsAt: 'asc' }, { hall: { name: 'asc' } }],
        take: LIMIT + 1,
      }),
    );
    const now = new Date();
    const items = rows.slice(0, LIMIT);
    const started = items.filter((r) => r.status === 'SCHEDULED' && r.startsAt <= now);
    const expected = await this.roster.expected(this.prisma, started);
    const branchIds = [...new Set(items.map((r) => r.branchId))];
    return {
      items: items.map((r) => toLessonView(r, expected.get(r.id)?.length ?? null, now)),
      generatedUntil: q.branchId
        ? await this.generator.generatedUntil([q.branchId])
        : await this.generator.generatedUntil(branchIds),
      truncated: rows.length > LIMIT,
    };
  }

  async detail(ctx: AccessContext, id: string): Promise<LessonDetail> {
    const row = await this.loadReadable(ctx, id);
    const now = new Date();
    const expected =
      row.status === 'SCHEDULED' && row.startsAt <= now
        ? ((await this.roster.expected(this.prisma, [row])).get(row.id)?.length ?? 0)
        : null;
    const [events, transfers] = await Promise.all([
      this.prisma.lessonEvent.findMany({
        where: { lessonId: id },
        orderBy: { createdAt: 'asc' },
        include: { actor: person },
      }),
      this.prisma.lessonTransferRequest.findMany({
        where: { lessonId: id },
        orderBy: { createdAt: 'desc' },
        include: TRANSFER_INCLUDE,
      }),
    ]);
    const hallIds = transfers.map((t) => t.proposedHallId).filter(Boolean) as string[];
    const halls = new Map(
      (
        await this.prisma.hall.findMany({
          where: { id: { in: hallIds } },
          select: { id: true, name: true },
        })
      ).map((h) => [h.id, h.name]),
    );
    const scope = ScheduleAccess.scope(owned(row));
    const future = row.status === 'SCHEDULED' && row.startsAt > now;
    const approve = ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_APPROVE, scope);
    return {
      ...toLessonView(row, expected, now),
      comment: row.comment,
      events: events.map((e) => ({
        id: e.id,
        action: e.action,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        reason: e.reason,
        data: e.data,
        actor: e.actor,
        createdAt: e.createdAt.toISOString(),
      })),
      abilities: {
        manage: ctx.canAccess(PERMISSIONS.SCHEDULE_MANAGE, scope),
        mark: row.status === 'SCHEDULED' && ScheduleAccess.canMark(ctx, owned(row)),
        correct: ctx.canAccess(PERMISSIONS.ATTENDANCE_CORRECT, scope),
        requestTransfer:
          future &&
          ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST, scope) &&
          ScheduleAccess.isOwn(ctx, owned(row)) &&
          !row.transferRequests.length,
        approveTransfer: approve,
        bookTrial:
          future &&
          row.groupId !== null &&
          (row.kind === 'REGULAR' || row.kind === 'ADDITIONAL') &&
          ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, scope),
        feedback: ScheduleAccess.canFeedback(ctx, owned(row)),
      },
      transferRequests: transfers.map((t) => toTransferView(t, halls, approve)),
      financeNote: FINANCE_NOTE,
    };
  }

  async history(ctx: AccessContext, id: string) {
    return (await this.detail(ctx, id)).events;
  }

  // ---------------------------------------------------------------------------
  // Проверка конфликтов (предварительная — для формы; при сохранении проверка повторяется)
  // ---------------------------------------------------------------------------
  private async candidate(
    db: Tx | PrismaService,
    branchId: string,
    hallId: string,
    coachId: string,
    date: string,
    startTime: string,
    endTime: string,
  ): Promise<OccupancyCandidate> {
    const branch = await db.branch.findUnique({
      where: { id: branchId },
      select: { timeZone: true },
    });
    if (!branch) throw AppException.notFound('Филиал не найден');
    const startMinute = toMinute(startTime);
    const endMinute = toMinute(endTime);
    if (endMinute <= startMinute)
      throw AppException.badRequest('Время окончания должно быть позже начала');
    return {
      branchId,
      hallId,
      coachId,
      date,
      startMinute,
      endMinute,
      startsAt: instantOf(date, startMinute, branch.timeZone),
      endsAt: instantOf(date, endMinute, branch.timeZone),
    };
  }

  async checkConflicts(ctx: AccessContext, dto: ConflictCheckDto): Promise<ConflictCheckResult> {
    const hall = await this.prisma.hall.findUnique({ where: { id: dto.hallId } });
    if (
      !hall ||
      !(
        ctx.canAccess(PERMISSIONS.SCHEDULE_READ, {
          organizationId: hall.organizationId,
          branchId: hall.branchId,
        }) ||
        ctx.canAccess(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST, {
          organizationId: hall.organizationId,
          branchId: hall.branchId,
        })
      )
    )
      throw AppException.notFound('Зал не найден');
    const c = await this.candidate(
      this.prisma,
      hall.branchId,
      hall.id,
      dto.coachId,
      dto.date,
      dto.startTime,
      dto.endTime,
    );
    return this.occupancy.check(this.prisma, [c], {
      excludeLessonIds: dto.excludeLessonId ? [dto.excludeLessonId] : [],
      checkHallAvailability: true,
    });
  }

  // ---------------------------------------------------------------------------
  // Разовые занятия (ТЗ 2.1.20, 2.2.3)
  // ---------------------------------------------------------------------------
  async createOneOff(
    ctx: AccessContext,
    user: RequestUser,
    dto: OneOffLessonDto,
    client: ClientInfo,
  ): Promise<LessonView> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: dto.branchId },
      select: { id: true, organizationId: true, status: true, timeZone: true },
    });
    if (
      !branch ||
      !ctx.canAccess(PERMISSIONS.SCHEDULE_MANAGE, {
        organizationId: branch.organizationId,
        branchId: branch.id,
      })
    )
      throw AppException.forbidden('Нет прав на изменение расписания филиала');
    if (branch.status !== 'ACTIVE') throw AppException.badRequest('Филиал в архиве');
    if (dto.date < todayIn(branch.timeZone))
      throw AppException.badRequest('Разовое занятие нельзя создать задним числом');
    await this.assertHallAndCoach(branch, dto.hallId, dto.coachId);
    if (dto.kind === 'INDIVIDUAL' && !dto.childId)
      throw AppException.badRequest('Для индивидуального занятия выберите ребёнка');
    if (dto.kind === 'ADDITIONAL' && !dto.childId && !dto.groupId)
      throw AppException.badRequest('Для дополнительного занятия выберите группу или ребёнка');
    if (dto.groupId) {
      const group = await this.prisma.group.findFirst({
        where: { id: dto.groupId, branchId: branch.id, status: 'ACTIVE' },
      });
      if (!group) throw AppException.badRequest('Группа не найдена в филиале или в архиве');
    }
    if (dto.childId) {
      const child = await this.prisma.child.findFirst({
        where: { id: dto.childId, organizationId: branch.organizationId, archivedAt: null },
      });
      if (!child) throw AppException.badRequest('Ребёнок не найден в организации филиала');
    }
    const c = await this.candidate(
      this.prisma,
      branch.id,
      dto.hallId,
      dto.coachId,
      dto.date,
      dto.startTime,
      dto.endTime,
    );
    if (c.startsAt <= new Date()) throw AppException.badRequest('Время занятия уже прошло');
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.occupancy.lock(tx, { hallIds: [c.hallId], coachIds: [c.coachId] });
        await this.occupancy.assertFree(tx, [c], { checkHallAvailability: true });
        const lesson = await tx.lesson.create({
          data: {
            organizationId: branch.organizationId,
            branchId: branch.id,
            hallId: c.hallId,
            coachId: c.coachId,
            groupId: dto.groupId ?? null,
            childId: dto.childId ?? null,
            kind: dto.kind,
            date: parseDateOnly(c.date),
            startMinute: c.startMinute,
            endMinute: c.endMinute,
            startsAt: c.startsAt,
            endsAt: c.endsAt,
            title: dto.title || null,
            comment: dto.comment || null,
            createdById: user.id,
          },
        });
        await tx.lessonEvent.create({
          data: {
            lessonId: lesson.id,
            action: 'created',
            toStatus: 'SCHEDULED',
            actorId: user.id,
            data: { kind: dto.kind, date: c.date, start: dto.startTime, end: dto.endTime },
          },
        });
        await recordOutbox(tx, {
          organizationId: branch.organizationId,
          branchId: branch.id,
          kind: 'ONE_OFF_CREATED',
          lessonId: lesson.id,
          childId: dto.childId ?? null,
          payload: { kind: dto.kind, coachId: c.coachId, date: c.date },
          dedupeKey: `lesson:${lesson.id}:created`,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'lesson.created',
            entityType: 'Lesson',
            entityId: lesson.id,
            organizationId: branch.organizationId,
            branchId: branch.id,
            data: { kind: dto.kind, hallId: c.hallId, coachId: c.coachId, date: c.date },
            client,
          },
          tx,
        );
        return lesson.id;
      });
      return toLessonView(
        await this.prisma.lesson.findUniqueOrThrow({ where: { id }, include: LESSON_LIST_INCLUDE }),
      );
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
  }

  async assertHallAndCoach(
    branch: { id: string; organizationId: string },
    hallId: string,
    coachId: string,
  ) {
    const [hall, coach] = await Promise.all([
      this.prisma.hall.findFirst({ where: { id: hallId, branchId: branch.id, status: 'ACTIVE' } }),
      this.prisma.coach.findFirst({
        where: {
          id: coachId,
          organizationId: branch.organizationId,
          status: 'ACTIVE',
          branches: { some: { branchId: branch.id } },
        },
      }),
    ]);
    if (!hall) throw AppException.badRequest('Зал не относится к филиалу или в архиве');
    if (!coach) throw AppException.badRequest('Тренер не работает в филиале или в архиве');
  }

  // ---------------------------------------------------------------------------
  // Исключения: отмена, праздник, перенос, замена (ТЗ 2.1.23)
  // ---------------------------------------------------------------------------
  private async loadManaged(ctx: AccessContext, id: string) {
    const row = await this.loadReadable(ctx, id);
    if (!ctx.canAccess(PERMISSIONS.SCHEDULE_MANAGE, ScheduleAccess.scope(owned(row))))
      throw AppException.forbidden('Переносы, отмены и замены выполняет методист');
    return row;
  }

  /** Перевод запланированного занятия в статус-исключение с защитой от двойной обработки. */
  private async setException(
    tx: Tx,
    row: LessonRow,
    status: 'CANCELLED' | 'HOLIDAY' | 'RESCHEDULED',
    data: Prisma.LessonUpdateManyMutationInput,
  ) {
    const updated = await tx.lesson.updateMany({
      where: { id: row.id, status: 'SCHEDULED' },
      data: { ...data, status },
    });
    if (updated.count === 0)
      throw AppException.conflict('Занятие уже изменено другим пользователем');
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CancelLessonDto,
    client: ClientInfo,
  ): Promise<LessonDetail> {
    const row = await this.loadManaged(ctx, id);
    if (row.status !== 'SCHEDULED')
      throw AppException.conflict('Отменить можно только запланированное занятие');
    if (row._count.marks > 0)
      throw AppException.conflict('По занятию отмечена посещаемость — отмена невозможна');
    const roster = (await this.roster.expected(this.prisma, [row])).get(row.id) ?? [];
    await this.prisma.$transaction(async (tx) => {
      await this.setException(tx, row, 'CANCELLED', {
        cancelKind: dto.kind,
        cancelReason: dto.reason,
      });
      await tx.trialBooking.updateMany({
        where: { lessonId: id, status: 'BOOKED' },
        data: { status: 'CANCELLED', cancelReason: `Занятие отменено: ${dto.reason}` },
      });
      await tx.lessonEvent.create({
        data: {
          lessonId: id,
          action: 'cancelled',
          fromStatus: 'SCHEDULED',
          toStatus: 'CANCELLED',
          reason: dto.reason,
          actorId: user.id,
          data: { cancelKind: dto.kind },
        },
      });
      await recordOutbox(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: 'LESSON_CANCELLED',
        lessonId: id,
        payload: {
          cancelKind: dto.kind,
          date: dateOnly(row.date),
          groupId: row.groupId,
          coachId: row.coachId,
          // ТЗ 2.1.23: отмена по вине школы не уменьшает начисление и не требует перерасчёта.
          chargeEffect: 'NONE',
          children: roster.map((r) => r.childId),
        },
        dedupeKey: `lesson:${id}:cancelled`,
      });
      if (dto.kind === 'SCHOOL')
        await this.notifyParents(tx, row, roster, 'lesson.cancelled', dto.reason);
      await this.systemTasks.close(`attendance:${id}`, 'Занятие отменено', user.id, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'lesson.cancelled',
          entityType: 'Lesson',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { cancelKind: dto.kind, reason: dto.reason },
          client,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  async markHoliday(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ReasonDto,
    client: ClientInfo,
  ): Promise<LessonDetail> {
    const row = await this.loadManaged(ctx, id);
    if (row.status !== 'SCHEDULED')
      throw AppException.conflict('Праздником можно отметить только запланированное занятие');
    if (row._count.marks > 0) throw AppException.conflict('По занятию отмечена посещаемость');
    await this.prisma.$transaction(async (tx) => {
      await this.setException(tx, row, 'HOLIDAY', { cancelReason: dto.reason });
      await tx.lessonEvent.create({
        data: {
          lessonId: id,
          action: 'holiday.manual',
          fromStatus: 'SCHEDULED',
          toStatus: 'HOLIDAY',
          reason: dto.reason,
          actorId: user.id,
        },
      });
      await recordOutbox(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: 'LESSON_HOLIDAY',
        lessonId: id,
        payload: { date: dateOnly(row.date), groupId: row.groupId, chargeEffect: 'NONE' },
        dedupeKey: `lesson:${id}:holiday`,
      });
      await this.systemTasks.close(`attendance:${id}`, 'Праздник', user.id, tx);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'lesson.holiday',
          entityType: 'Lesson',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { reason: dto.reason },
          client,
        },
        tx,
      );
    });
    return this.detail(ctx, id);
  }

  /**
   * Перенос занятия без изменения шаблона: исходное → «Перенесено», новое занятие связано с ним.
   * Используется методистом напрямую и при одобрении заявки тренера (в той же транзакции).
   */
  async applyMove(
    tx: Tx,
    row: LessonRow,
    target: MoveTarget,
    actorId: string,
    meta: { requestId?: string } = {},
  ): Promise<string> {
    if (row.status !== 'SCHEDULED')
      throw AppException.conflict('Перенести можно только запланированное занятие');
    if (row.startsAt <= new Date()) throw AppException.conflict('Занятие уже началось или прошло');
    if (row.replacement) throw AppException.conflict('У занятия уже есть заменяющее занятие');
    const hallId = target.hallId ?? row.hallId;
    if (hallId !== row.hallId) {
      const hall = await tx.hall.findFirst({
        where: { id: hallId, branchId: row.branchId, status: 'ACTIVE' },
      });
      if (!hall) throw AppException.badRequest('Зал не относится к филиалу занятия');
    }
    const c = await this.candidate(
      tx,
      row.branchId,
      hallId,
      row.coachId,
      target.date,
      target.startTime,
      target.endTime,
    );
    if (c.startsAt <= new Date()) throw AppException.badRequest('Новое время уже прошло');
    await this.occupancy.lock(tx, { hallIds: [row.hallId, hallId], coachIds: [row.coachId] });
    await this.occupancy.assertFree(tx, [c], {
      excludeLessonIds: [row.id],
      checkHallAvailability: true,
    });
    await this.setException(tx, row, 'RESCHEDULED', {});
    const created = await tx.lesson.create({
      data: {
        organizationId: row.organizationId,
        branchId: row.branchId,
        hallId,
        coachId: row.coachId,
        groupId: row.groupId,
        childId: row.childId,
        kind: row.kind,
        date: parseDateOnly(c.date),
        startMinute: c.startMinute,
        endMinute: c.endMinute,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        originLessonId: row.id,
        origin: 'TRANSFER',
        title: row.title,
        comment: row.comment,
        createdById: actorId,
      },
    });
    // Записи на пробное переходят на новое время вместе с занятием.
    await tx.trialBooking.updateMany({
      where: { lessonId: row.id, status: 'BOOKED' },
      data: { lessonId: created.id },
    });
    const move = {
      from: { date: dateOnly(row.date), start: clock(row.startMinute), hallId: row.hallId },
      to: { date: c.date, start: target.startTime, end: target.endTime, hallId },
      requestId: meta.requestId ?? null,
    };
    await tx.lessonEvent.createMany({
      data: [
        {
          lessonId: row.id,
          action: 'rescheduled',
          fromStatus: 'SCHEDULED',
          toStatus: 'RESCHEDULED',
          reason: target.reason,
          actorId,
          data: { ...move, newLessonId: created.id },
        },
        {
          lessonId: created.id,
          action: 'created_by_transfer',
          toStatus: 'SCHEDULED',
          reason: target.reason,
          actorId,
          data: { ...move, originLessonId: row.id },
        },
      ],
    });
    await recordOutbox(tx, {
      organizationId: row.organizationId,
      branchId: row.branchId,
      kind: 'LESSON_RESCHEDULED',
      lessonId: row.id,
      payload: { ...move, newLessonId: created.id, chargeEffect: 'NONE' },
      dedupeKey: `lesson:${row.id}:rescheduled`,
    });
    await this.systemTasks.close(`attendance:${row.id}`, 'Занятие перенесено', actorId, tx);
    return created.id;
  }

  async reschedule(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RescheduleDto,
    client: ClientInfo,
  ): Promise<LessonDetail> {
    const row = await this.loadManaged(ctx, id);
    try {
      const newId = await this.prisma.$transaction(async (tx) => {
        const created = await this.applyMove(tx, row, dto, user.id);
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'lesson.rescheduled',
            entityType: 'Lesson',
            entityId: id,
            organizationId: row.organizationId,
            branchId: row.branchId,
            data: { to: dto.date, start: dto.startTime, newLessonId: created, reason: dto.reason },
            client,
          },
          tx,
        );
        return created;
      });
      return this.detail(ctx, newId);
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
  }

  /** Заменяющее занятие для отменённого или праздничного (ТЗ 2.1.23). Сроки 5/30 не утверждены (Q-GS1). */
  async createReplacement(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: RescheduleDto,
    client: ClientInfo,
  ): Promise<LessonDetail> {
    const row = await this.loadManaged(ctx, id);
    if (row.status !== 'CANCELLED' && row.status !== 'HOLIDAY')
      throw AppException.conflict('Замена назначается для отменённого или праздничного занятия');
    if (row.replacement) throw AppException.conflict('Заменяющее занятие уже назначено');
    const settings = await this.prisma.organizationTaskSettings.findUnique({
      where: { organizationId: row.organizationId },
    });
    if (settings?.replacementDeadlinesEnabled) {
      const limit = addDays(dateOnly(row.date), settings.replacementHoldCalendarDays);
      if (dto.date > limit)
        throw AppException.badRequest(
          `Заменяющее занятие должно пройти не позднее ${limit} (настройка организации)`,
        );
    }
    const hallId = dto.hallId ?? row.hallId;
    if (hallId !== row.hallId) {
      const hall = await this.prisma.hall.findFirst({
        where: { id: hallId, branchId: row.branchId, status: 'ACTIVE' },
      });
      if (!hall) throw AppException.badRequest('Зал не относится к филиалу занятия');
    }
    const c = await this.candidate(
      this.prisma,
      row.branchId,
      hallId,
      row.coachId,
      dto.date,
      dto.startTime,
      dto.endTime,
    );
    if (c.startsAt <= new Date()) throw AppException.badRequest('Время замены уже прошло');
    const roster = (await this.roster.expected(this.prisma, [row])).get(row.id) ?? [];
    try {
      const newId = await this.prisma.$transaction(async (tx) => {
        await this.occupancy.lock(tx, { hallIds: [hallId], coachIds: [row.coachId] });
        await this.occupancy.assertFree(tx, [c], { checkHallAvailability: true });
        const created = await tx.lesson.create({
          data: {
            organizationId: row.organizationId,
            branchId: row.branchId,
            hallId,
            coachId: row.coachId,
            groupId: row.groupId,
            childId: row.childId,
            kind: row.kind,
            date: parseDateOnly(c.date),
            startMinute: c.startMinute,
            endMinute: c.endMinute,
            startsAt: c.startsAt,
            endsAt: c.endsAt,
            originLessonId: row.id,
            origin: 'REPLACEMENT',
            title: row.title,
            createdById: user.id,
          },
        });
        await tx.lessonEvent.createMany({
          data: [
            {
              lessonId: row.id,
              action: 'replacement_scheduled',
              reason: dto.reason,
              actorId: user.id,
              data: { replacementLessonId: created.id, date: c.date, start: dto.startTime },
            },
            {
              lessonId: created.id,
              action: 'created_as_replacement',
              toStatus: 'SCHEDULED',
              reason: dto.reason,
              actorId: user.id,
              data: { originLessonId: row.id },
            },
          ],
        });
        await recordOutbox(tx, {
          organizationId: row.organizationId,
          branchId: row.branchId,
          kind: 'REPLACEMENT_SCHEDULED',
          lessonId: created.id,
          payload: {
            originLessonId: row.id,
            originStatus: row.status,
            date: c.date,
            // Замена проводится без повторного начисления оплаты (ТЗ 2.1.23).
            repeatCharge: false,
          },
          dedupeKey: `lesson:${row.id}:replacement`,
        });
        await this.notifyParents(
          tx,
          row,
          roster,
          'lesson.replacement',
          `${c.date} ${dto.startTime}`,
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'lesson.replacement_created',
            entityType: 'Lesson',
            entityId: created.id,
            organizationId: row.organizationId,
            branchId: row.branchId,
            data: { originLessonId: row.id, date: c.date, start: dto.startTime },
            client,
          },
          tx,
        );
        return created.id;
      });
      return this.detail(ctx, newId);
    } catch (error) {
      throw lessonOverlapError(error) ?? error;
    }
  }

  /** Событие уведомления родителей: канал не подключён — сохраняется со статусом «ожидает канал». */
  private async notifyParents(
    tx: Tx,
    row: LessonRow,
    roster: readonly { childId: string }[],
    kind: string,
    text: string,
  ) {
    const parentIds = await parentIdsOf(
      tx,
      roster.map((r) => r.childId),
    );
    if (parentIds.length === 0) return;
    const when = `${dateOnly(row.date)} ${clock(row.startMinute)}`;
    await this.notifications.notifyParents(
      parentIds,
      {
        organizationId: row.organizationId,
        kind,
        title:
          kind === 'lesson.cancelled'
            ? `Занятие ${when} отменено`
            : `Назначено заменяющее занятие для ${when}`,
        body: text,
        entityType: 'Lesson',
        entityId: row.id,
        dedupeKey: `${kind}:${row.id}`,
      },
      tx,
    );
  }

  // ---------------------------------------------------------------------------
  // Справочник праздников (ТЗ 2.2.1)
  // ---------------------------------------------------------------------------
  private toHoliday(h: {
    id: string;
    organizationId: string;
    date: Date;
    name: string;
    createdAt: Date;
  }): HolidayView {
    return {
      id: h.id,
      organizationId: h.organizationId,
      date: dateOnly(h.date),
      name: h.name,
      createdAt: h.createdAt.toISOString(),
    };
  }

  async holidays(ctx: AccessContext, q: HolidayQueryDto): Promise<HolidayView[]> {
    const scope = ctx.scopeFilter(PERMISSIONS.SCHEDULE_READ);
    const own = ctx.scopeFilter(PERMISSIONS.SCHEDULE_READ_OWN);
    if (scope.kind === 'none' && own.kind === 'none') throw AppException.forbidden();
    const orgFilter =
      scope.kind === 'all' || own.kind === 'all'
        ? {}
        : {
            organizationId: {
              in: [
                ...(scope.kind === 'scoped' ? scope.organizationIds : []),
                ...(own.kind === 'scoped' ? own.organizationIds : []),
                ...(
                  await this.prisma.branch.findMany({
                    where: {
                      id: {
                        in: [
                          ...(scope.kind === 'scoped' ? scope.branchIds : []),
                          ...(own.kind === 'scoped' ? own.branchIds : []),
                        ],
                      },
                    },
                    select: { organizationId: true },
                  })
                ).map((b) => b.organizationId),
              ],
            },
          };
    const rows = await this.prisma.schoolHoliday.findMany({
      where: {
        archivedAt: null,
        ...orgFilter,
        ...(q.organizationId ? { organizationId: q.organizationId } : {}),
        ...(q.year
          ? {
              date: {
                gte: parseDateOnly(`${q.year}-01-01`),
                lte: parseDateOnly(`${q.year}-12-31`),
              },
            }
          : {}),
      },
      orderBy: { date: 'asc' },
    });
    return rows.map((h) => this.toHoliday(h));
  }

  async createHoliday(
    ctx: AccessContext,
    user: RequestUser,
    dto: HolidayDto,
    client: ClientInfo,
  ): Promise<{ holiday: HolidayView; lessonsMarked: number; lessonsWithMarks: number }> {
    if (!ctx.canAccess(PERMISSIONS.SCHEDULE_MANAGE, { organizationId: dto.organizationId }))
      throw AppException.forbidden('Справочник праздников ведётся на уровне организации');
    const exists = await this.prisma.schoolHoliday.findFirst({
      where: {
        organizationId: dto.organizationId,
        date: parseDateOnly(dto.date),
        archivedAt: null,
      },
    });
    if (exists) throw AppException.conflict('На эту дату праздник уже указан');
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.schoolHoliday.create({
        data: {
          organizationId: dto.organizationId,
          date: parseDateOnly(dto.date),
          name: dto.name,
          createdById: user.id,
        },
      });
      // Занятия на дату остаются в календаре со статусом «Праздник» (ТЗ 2.2.1). Занятия с
      // отметками не меняются — они уже проведены.
      const lessons = await tx.lesson.findMany({
        where: {
          organizationId: dto.organizationId,
          date: parseDateOnly(dto.date),
          status: 'SCHEDULED',
        },
        select: { id: true, branchId: true },
      });
      const withMarks = await withMarkCounts(
        tx,
        lessons.map((l) => ({ ...l, _count: {} })),
      );
      const free = withMarks.filter((l) => l._count.marks === 0);
      if (free.length) {
        await tx.lesson.updateMany({
          where: { id: { in: free.map((l) => l.id) }, status: 'SCHEDULED' },
          data: { status: 'HOLIDAY', cancelReason: dto.name },
        });
        await tx.lessonEvent.createMany({
          data: free.map((l) => ({
            lessonId: l.id,
            action: 'holiday.applied',
            fromStatus: 'SCHEDULED' as const,
            toStatus: 'HOLIDAY' as const,
            reason: dto.name,
            actorId: user.id,
            data: { holidayId: holiday.id },
          })),
        });
        for (const l of free)
          await recordOutbox(tx, {
            organizationId: dto.organizationId,
            branchId: l.branchId,
            kind: 'LESSON_HOLIDAY',
            lessonId: l.id,
            payload: { holidayId: holiday.id, date: dto.date, chargeEffect: 'NONE' },
            dedupeKey: `lesson:${l.id}:holiday:${holiday.id}`,
          });
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'holiday.created',
          entityType: 'SchoolHoliday',
          entityId: holiday.id,
          organizationId: dto.organizationId,
          data: { date: dto.date, name: dto.name, lessons: free.length },
          client,
        },
        tx,
      );
      return {
        holiday: this.toHoliday(holiday),
        lessonsMarked: free.length,
        lessonsWithMarks: lessons.length - free.length,
      };
    });
  }

  /** Отмена праздника: занятия, переведённые справочником, возвращаются в расписание, если зал свободен. */
  async archiveHoliday(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    const holiday = await this.prisma.schoolHoliday.findUnique({ where: { id } });
    if (!holiday || holiday.archivedAt) throw AppException.notFound('Праздник не найден');
    if (!ctx.canAccess(PERMISSIONS.SCHEDULE_MANAGE, { organizationId: holiday.organizationId }))
      throw AppException.forbidden();
    await this.prisma.$transaction(async (tx) => {
      await tx.schoolHoliday.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'holiday.archived',
          entityType: 'SchoolHoliday',
          entityId: id,
          organizationId: holiday.organizationId,
          data: { date: dateOnly(holiday.date) },
          client,
        },
        tx,
      );
    });
    const lessons = await this.prisma.lesson.findMany({
      where: {
        organizationId: holiday.organizationId,
        date: holiday.date,
        status: 'HOLIDAY',
        events: { none: { action: 'holiday.manual' } },
      },
      select: { id: true },
    });
    let restored = 0;
    let skipped = 0;
    for (const l of lessons) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.lesson.updateMany({
            where: { id: l.id, status: 'HOLIDAY' },
            data: { status: 'SCHEDULED', cancelReason: null },
          });
          if (updated.count)
            await tx.lessonEvent.create({
              data: {
                lessonId: l.id,
                action: 'holiday.reverted',
                fromStatus: 'HOLIDAY',
                toStatus: 'SCHEDULED',
                actorId: user.id,
                data: { holidayId: id },
              },
            });
        });
        restored++;
      } catch {
        skipped++;
      }
    }
    return { restored, skipped };
  }

  // ---------------------------------------------------------------------------
  // Карточка зала (ТЗ 2.1.22): занятость, исключения, доступность, группы, конфликты
  // ---------------------------------------------------------------------------
  async hallCard(
    ctx: AccessContext,
    hallId: string,
    from?: string,
    to?: string,
  ): Promise<HallCard> {
    const hall = await this.prisma.hall.findUnique({
      where: { id: hallId },
      include: { branch: { select: { id: true, name: true, timeZone: true } } },
    });
    if (
      !hall ||
      !(
        ctx.canAccess(PERMISSIONS.SCHEDULE_READ, {
          organizationId: hall.organizationId,
          branchId: hall.branchId,
        }) ||
        ctx.canAccess(PERMISSIONS.GROUPS_READ, {
          organizationId: hall.organizationId,
          branchId: hall.branchId,
        })
      )
    )
      throw AppException.notFound('Зал не найден');
    const today = todayIn(hall.branch.timeZone);
    const periodFrom = from ?? today;
    const periodTo = to ?? addDays(periodFrom, 13);
    this.assertRange(periodFrom, periodTo);
    const [rows, groups] = await Promise.all([
      this.prisma.lesson
        .findMany({
          where: {
            hallId,
            date: { gte: parseDateOnly(periodFrom), lte: parseDateOnly(periodTo) },
          },
          include: LESSON_LIST_INCLUDE,
          orderBy: { startsAt: 'asc' },
          take: 1500,
        })
        .then((found) => withMarkCounts(this.prisma, found)),
      this.prisma.group.findMany({
        where: { hallId, status: 'ACTIVE' },
        include: {
          coach: { select: { fullName: true } },
          slots: {
            where: { archivedAt: null },
            orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
            select: { id: true, dayOfWeek: true, startMinute: true, endMinute: true },
          },
        },
        orderBy: { name: 'asc' },
      }),
    ]);
    const now = new Date();
    const hallExpected = await this.roster.expected(
      this.prisma,
      rows.filter((r) => r.status === 'SCHEDULED' && r.startsAt <= now),
    );
    const view = (r: (typeof rows)[number]) =>
      toLessonView(r, hallExpected.get(r.id)?.length ?? null, now);
    const lessons = rows.map(view);
    const availability = (hall.availability as Availability) ?? null;
    const occupying = rows.filter((r) => r.status === 'SCHEDULED');
    const outside = availability
      ? occupying
          .filter(
            (r) =>
              checkAvailability(
                availability,
                isoDayOfWeek(dateOnly(r.date)),
                r.startMinute,
                r.endMinute,
              ).status === 'OUTSIDE',
          )
          .map(view)
      : [];
    let availableMinutes: number | null = availability ? 0 : null;
    if (availability)
      for (let d = periodFrom; d <= periodTo; d = addDays(d, 1)) {
        const day = availability.find((a) => a.dayOfWeek === isoDayOfWeek(d));
        for (const i of day?.intervals ?? [])
          availableMinutes! += (i.to === '24:00' ? 1440 : toMinute(i.to)) - toMinute(i.from);
      }
    return {
      id: hall.id,
      name: hall.name,
      status: hall.status,
      branch: hall.branch,
      areaSqm: hall.areaSqm?.toFixed(2) ?? null,
      purpose: hall.purpose,
      availability: availability ?? null,
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        coach: g.coach.fullName,
        slots: g.slots,
      })),
      lessons,
      period: { from: periodFrom, to: periodTo },
      summary: {
        regular: rows.filter((r) => r.slotId !== null && r.status === 'SCHEDULED').length,
        oneOff: rows.filter((r) => r.slotId === null && r.status === 'SCHEDULED').length,
        cancelled: rows.filter((r) => r.status !== 'SCHEDULED').length,
        occupiedHours:
          Math.round(
            (occupying.reduce((sum, r) => sum + (r.endMinute - r.startMinute), 0) / 60) * 10,
          ) / 10,
        availableHours:
          availableMinutes === null ? null : Math.round((availableMinutes / 60) * 10) / 10,
      },
      outsideAvailability: outside,
      rentalConnected: this.occupancy.rentalConnected,
    };
  }
}
