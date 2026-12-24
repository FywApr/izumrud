import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  SUBSTITUTION_DISPLAY_LABELS,
  type Paginated,
  type PayrollSubstitutionRow,
  type SubstitutionDetail,
  type SubstitutionDisplayStatus,
  type SubstitutionEventAction,
  type SubstitutionEventView,
  type SubstitutionView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { lessonTitle } from './lesson-view.js';
import {
  lessonOverlapError,
  OccupancyService,
  type OccupancyCandidate,
} from './occupancy.service.js';
import { ScheduleAccess } from './schedule-access.js';
import { recordOutbox, usersWithPermission } from './schedule-support.js';
import { RosterService } from './roster.service.js';
import { clock } from './schedule-time.js';
import type {
  CancelSubstitutionDto,
  CreateSubstitutionDto,
  SubstitutionListQueryDto,
} from './substitutions.dto.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;

const SUB_INCLUDE = {
  branch: { select: { name: true } },
  lesson: {
    select: {
      id: true,
      kind: true,
      title: true,
      status: true,
      date: true,
      startMinute: true,
      endMinute: true,
      endsAt: true,
      groupId: true,
      group: { select: { name: true } },
    },
  },
  replacedCoach: { select: { id: true, fullName: true, userId: true } },
  substituteCoach: { select: { id: true, fullName: true, userId: true } },
} satisfies Prisma.CoachSubstitutionInclude;

type SubBase = Prisma.CoachSubstitutionGetPayload<{ include: typeof SUB_INCLUDE }>;
/** Строка замены с числом отметок занятия (`lesson._count.marks`), см. `withMarks`. */
type SubRow = Omit<SubBase, 'lesson'> & {
  lesson: SubBase['lesson'] & { _count: { marks: number } };
};

/**
 * Число отметок занятий выбранных замен одним запросом по индексу `(lesson_id, child_id)`: относительный
 * `_count.marks` Prisma считает агрегатом по всей таблице `attendance_marks`.
 */
async function withMarks(
  db: Pick<Tx, 'attendanceMark'>,
  rows: readonly SubBase[],
): Promise<SubRow[]> {
  const counts = new Map<string, number>();
  if (rows.length) {
    const grouped = await db.attendanceMark.groupBy({
      by: ['lessonId'],
      where: { lessonId: { in: rows.map((r) => r.lessonId) } },
      _count: { _all: true },
    });
    for (const g of grouped) counts.set(g.lessonId, g._count._all);
  }
  return rows.map((r) => ({
    ...r,
    lesson: { ...r.lesson, _count: { marks: counts.get(r.lessonId) ?? 0 } },
  }));
}

/**
 * Замены тренеров с двойным подтверждением (ТЗ 2.3.5).
 *
 * Назначение меняет тренера одного занятия (`lessons.coach_id`) без изменения шаблона группы,
 * с теми же проверками занятости, что и остальное расписание (advisory-блокировка тренера +
 * `OccupancyService` + EXCLUDE в БД). Статусы: PENDING → CONFIRMED | CANCELLED; «Проведена,
 * ожидает подтверждения» вычисляется (занятие закончилось и посещаемость отмечена). Подтверждения
 * принимаются только по проведённому занятию с отметками: замещающий — только пользователь,
 * связанный с замещающим тренером; методист — `schedule.substitutions.approve`, не он же.
 * Деньги не рассчитываются и не проводятся (формула не утверждена, Q-PAY-04); для зарплаты (B8)
 * предоставляется выборка подтверждённых замен `confirmedForPayroll`.
 */
@Injectable()
export class SubstitutionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly occupancy: OccupancyService,
    private readonly notifications: NotificationsService,
    private readonly roster: RosterService,
  ) {}

  // ---------------------------------------------------------------------------
  // Представление
  // ---------------------------------------------------------------------------
  private static held(row: SubRow, now = new Date()) {
    return row.lesson.endsAt <= now;
  }

  private static displayStatus(row: SubRow, now = new Date()): SubstitutionDisplayStatus {
    if (row.status !== 'PENDING') return row.status;
    return SubstitutionsService.held(row, now) && row.lesson._count.marks > 0
      ? 'HELD_AWAITING_CONFIRMATION'
      : 'PENDING';
  }

  private toView(ctx: AccessContext, row: SubRow): SubstitutionView {
    const now = new Date();
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    const display = SubstitutionsService.displayStatus(row, now);
    const ready = row.status === 'PENDING' && display === 'HELD_AWAITING_CONFIRMATION';
    const isSubstituteUser =
      Boolean(row.substituteCoach.userId) && row.substituteCoach.userId === ctx.userId;
    return {
      id: row.id,
      organizationId: row.organizationId,
      branchId: row.branchId,
      branchName: row.branch.name,
      lessonId: row.lessonId,
      date: dateOnly(row.lesson.date),
      startTime: clock(row.lesson.startMinute),
      endTime: clock(row.lesson.endMinute),
      groupId: row.lesson.groupId,
      groupName: row.lesson.group?.name ?? null,
      lessonTitle: lessonTitle(row.lesson),
      replacedCoach: { id: row.replacedCoach.id, fullName: row.replacedCoach.fullName },
      substituteCoach: { id: row.substituteCoach.id, fullName: row.substituteCoach.fullName },
      basis: row.basis,
      status: row.status,
      displayStatus: display,
      displayStatusLabel: SUBSTITUTION_DISPLAY_LABELS[display],
      lessonHeld: SubstitutionsService.held(row, now),
      attendanceMarked: row.lesson._count.marks > 0,
      substituteConfirmation: {
        confirmed: row.substituteConfirmedAt !== null,
        at: row.substituteConfirmedAt?.toISOString() ?? null,
      },
      methodistConfirmation: {
        confirmed: row.methodistConfirmedAt !== null,
        at: row.methodistConfirmedAt?.toISOString() ?? null,
      },
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      eligibleForPayroll: row.payrollEligible,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelReason: row.cancelReason,
      createdAt: row.createdAt.toISOString(),
      actions: {
        confirmAsSubstitute:
          ready &&
          row.substituteConfirmedAt === null &&
          isSubstituteUser &&
          ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN, scope),
        confirmAsMethodist:
          ready &&
          row.methodistConfirmedAt === null &&
          !isSubstituteUser &&
          ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_APPROVE, scope),
        cancel: row.status === 'PENDING' && ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_MANAGE, scope),
      },
    };
  }

  /** Видимость: полное чтение/управление/согласование в области либо «своя» замена тренера. */
  private canSee(ctx: AccessContext, row: SubRow): boolean {
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    if (
      ctx.canAccess(P.SCHEDULE_READ, scope) ||
      ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_MANAGE, scope) ||
      ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_APPROVE, scope)
    )
      return true;
    const party =
      row.replacedCoach.userId === ctx.userId || row.substituteCoach.userId === ctx.userId;
    return (
      party &&
      (ctx.canAccess(P.SCHEDULE_READ_OWN, scope) ||
        ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN, scope))
    );
  }

  private async load(id: string, db: Tx | PrismaService = this.prisma): Promise<SubRow> {
    const found = await db.coachSubstitution.findUnique({ where: { id }, include: SUB_INCLUDE });
    if (!found) throw AppException.notFound('Замена не найдена');
    const [row] = await withMarks(db, [found]);
    return row as SubRow;
  }

  private async loadVisible(ctx: AccessContext, id: string): Promise<SubRow> {
    const row = await this.load(id);
    if (!this.canSee(ctx, row)) throw AppException.notFound('Замена не найдена');
    return row;
  }

  async get(ctx: AccessContext, id: string): Promise<SubstitutionDetail> {
    const row = await this.loadVisible(ctx, id);
    const events = await this.prisma.coachSubstitutionEvent.findMany({
      where: { substitutionId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { actor: { select: { fullName: true } } },
    });
    const history: SubstitutionEventView[] = events.map((e) => ({
      id: e.id,
      action: e.action as SubstitutionEventAction,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      reason: e.reason,
      actorId: e.actorId,
      actorName: e.actor?.fullName ?? null,
      createdAt: e.createdAt.toISOString(),
    }));
    return { ...this.toView(ctx, row), events: history };
  }

  // ---------------------------------------------------------------------------
  // Список
  // ---------------------------------------------------------------------------
  async list(
    ctx: AccessContext,
    q: SubstitutionListQueryDto,
  ): Promise<Paginated<SubstitutionView>> {
    const or: Prisma.CoachSubstitutionWhereInput[] = [];
    if (!q.mine)
      for (const permission of [
        P.SCHEDULE_READ,
        P.SCHEDULE_SUBSTITUTIONS_MANAGE,
        P.SCHEDULE_SUBSTITUTIONS_APPROVE,
      ]) {
        const branch = ScheduleAccess.branchWhere(ctx, permission);
        if (branch) or.push({ branch });
      }
    const party: Prisma.CoachSubstitutionWhereInput = {
      OR: [{ replacedCoach: { userId: ctx.userId } }, { substituteCoach: { userId: ctx.userId } }],
    };
    for (const permission of [P.SCHEDULE_READ_OWN, P.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN]) {
      const branch = ScheduleAccess.branchWhere(ctx, permission);
      if (branch) or.push({ AND: [{ branch }, party] });
    }
    if (or.length === 0) throw AppException.forbidden();
    const now = new Date();
    const heldMarked = { endsAt: { lte: now }, marks: { some: {} } };
    const where: Prisma.CoachSubstitutionWhereInput = {
      AND: [
        { OR: or },
        q.mine ? party : {},
        q.branchId ? { branchId: q.branchId } : {},
        q.lessonId ? { lessonId: q.lessonId } : {},
        q.coachId ? { OR: [{ replacedCoachId: q.coachId }, { substituteCoachId: q.coachId }] } : {},
        q.from || q.to
          ? {
              lesson: {
                date: {
                  ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
                  ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
                },
              },
            }
          : {},
        q.payrollEligible === undefined ? {} : { payrollEligible: q.payrollEligible },
        q.status === 'CONFIRMED' || q.status === 'CANCELLED' ? { status: q.status } : {},
        q.status === 'HELD_AWAITING_CONFIRMATION' ? { status: 'PENDING', lesson: heldMarked } : {},
        q.status === 'PENDING' ? { status: 'PENDING', NOT: { lesson: heldMarked } } : {},
      ],
    };
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [total, found] = await Promise.all([
      this.prisma.coachSubstitution.count({ where }),
      this.prisma.coachSubstitution.findMany({
        where,
        include: SUB_INCLUDE,
        orderBy: [{ lesson: { date: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }],
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
    ]);
    const rows = await withMarks(this.prisma, found);
    return {
      items: rows.map((r) => this.toView(ctx, r)),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  /**
   * Для расчёта зарплаты (B8): подтверждённые замены по дате занятия. Одна запись на занятие
   * (частичный UNIQUE), отменённые и неподтверждённые не попадают; суммы не рассчитываются (Q-PAY-04).
   *
   * `cutoff` — состояние «на момент» расчёта: учитываются только замены, перешедшие в CONFIRMED
   * (`confirmedAt` — момент финального подтверждения, не раньше обоих подтверждений сторон) не позже
   * cutoff; подтверждённые позже попадут в следующий запуск/период. CONFIRMED — терминальный статус
   * (отмена подтверждённой замены запрещена), поэтому фильтра по `confirmedAt` достаточно для
   * воспроизводимости. `db` — клиент транзакции запуска расчёта (по умолчанию — общий клиент).
   */
  async confirmedForPayroll(
    params: {
      from: string;
      to: string;
      organizationId?: string;
      branchIds?: readonly string[];
      substituteCoachId?: string;
      cutoff?: Date;
    },
    db: Tx | PrismaService = this.prisma,
  ): Promise<PayrollSubstitutionRow[]> {
    const rows = await db.coachSubstitution.findMany({
      where: {
        status: 'CONFIRMED',
        payrollEligible: true,
        ...(params.cutoff ? { confirmedAt: { not: null, lte: params.cutoff } } : {}),
        lesson: { date: { gte: parseDateOnly(params.from), lte: parseDateOnly(params.to) } },
        ...(params.organizationId ? { organizationId: params.organizationId } : {}),
        ...(params.branchIds ? { branchId: { in: [...params.branchIds] } } : {}),
        ...(params.substituteCoachId ? { substituteCoachId: params.substituteCoachId } : {}),
      },
      include: { lesson: { select: { date: true } } },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => ({
      substitutionId: r.id,
      lessonId: r.lessonId,
      organizationId: r.organizationId,
      branchId: r.branchId,
      date: dateOnly(r.lesson.date),
      replacedCoachId: r.replacedCoachId,
      substituteCoachId: r.substituteCoachId,
      confirmedAt: (r.confirmedAt as Date).toISOString(),
    }));
  }

  /** См. `RosterService.heldLessonIds` (единое правило «Проведено», ADR-088). */
  heldLessonIds(
    lessonIds: readonly string[],
    db: Tx | PrismaService = this.prisma,
    now = new Date(),
  ): Promise<Set<string>> {
    return this.roster.heldLessonIds(db, lessonIds, now);
  }

  // ---------------------------------------------------------------------------
  // Внутренние помощники
  // ---------------------------------------------------------------------------
  private async lockRow(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM coach_substitutions WHERE id = ${id}::uuid FOR UPDATE`;
  }

  private async event(
    tx: Tx,
    substitutionId: string,
    e: {
      action: SubstitutionEventAction;
      from?: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | null;
      to?: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | null;
      reason?: string | null;
      actorId: string;
      data?: Prisma.InputJsonValue;
    },
  ) {
    await tx.coachSubstitutionEvent.create({
      data: {
        substitutionId,
        action: e.action,
        fromStatus: e.from ?? null,
        toStatus: e.to ?? null,
        reason: e.reason ?? null,
        actorId: e.actorId,
        ...(e.data ? { data: e.data } : {}),
      },
    });
  }

  private candidate(
    lesson: {
      branchId: string;
      hallId: string;
      date: Date;
      startMinute: number;
      endMinute: number;
      startsAt: Date;
      endsAt: Date;
    },
    coachId: string,
  ): OccupancyCandidate {
    return {
      branchId: lesson.branchId,
      hallId: lesson.hallId,
      coachId,
      date: dateOnly(lesson.date),
      startMinute: lesson.startMinute,
      endMinute: lesson.endMinute,
      startsAt: lesson.startsAt,
      endsAt: lesson.endsAt,
    };
  }

  private static mapError(error: unknown): unknown {
    const text = String((error as { message?: string })?.message ?? error);
    if (
      text.includes('coach_substitutions_one_active_per_lesson_key') ||
      (error as { code?: string })?.code === 'P2002'
    )
      return AppException.conflict('По занятию уже есть действующая замена');
    return lessonOverlapError(error) ?? error;
  }

  // ---------------------------------------------------------------------------
  // Назначение
  // ---------------------------------------------------------------------------
  async create(
    ctx: AccessContext,
    user: RequestUser,
    lessonId: string,
    dto: CreateSubstitutionDto,
    client: ClientInfo,
  ): Promise<SubstitutionDetail> {
    const lesson = await this.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { group: { select: { name: true } }, coach: { select: { userId: true } } },
    });
    const scope = lesson && { organizationId: lesson.organizationId, branchId: lesson.branchId };
    if (!lesson || !scope) throw AppException.notFound('Занятие не найдено');
    if (!ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_MANAGE, scope)) {
      if (!ctx.canAccess(P.SCHEDULE_READ, scope)) throw AppException.notFound('Занятие не найдено');
      throw AppException.forbidden('Назначение замены доступно методисту');
    }

    // Идемпотентность: повтор с тем же ключом возвращает уже созданную замену.
    if (dto.requestKey) {
      const existing = await this.prisma.coachSubstitution.findUnique({
        where: { requestKey: dto.requestKey },
      });
      if (existing) {
        if (existing.lessonId !== lessonId || existing.substituteCoachId !== dto.substituteCoachId)
          throw AppException.conflict('Ключ запроса уже использован для другой замены');
        return this.get(ctx, existing.id);
      }
    }

    if (lesson.status !== 'SCHEDULED')
      throw AppException.conflict(
        'Замена возможна только для запланированного или проведённого занятия',
      );
    if (lesson.coachId === dto.substituteCoachId)
      throw AppException.badRequest('Замещающий тренер совпадает с тренером занятия');
    const substitute = await this.prisma.coach.findFirst({
      where: {
        id: dto.substituteCoachId,
        organizationId: lesson.organizationId,
        status: 'ACTIVE',
        branches: { some: { branchId: lesson.branchId } },
      },
      select: { id: true, userId: true },
    });
    if (!substitute) throw AppException.badRequest('Тренер не работает в филиале или в архиве');

    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        await this.occupancy.lock(tx, { coachIds: [lesson.coachId, substitute.id] });
        // Перечитываем под блокировкой: тренер занятия мог смениться.
        const fresh = await tx.lesson.findUniqueOrThrow({ where: { id: lessonId } });
        if (fresh.status !== 'SCHEDULED')
          throw AppException.conflict(
            'Замена возможна только для запланированного или проведённого занятия',
          );
        if (fresh.coachId === substitute.id)
          throw AppException.badRequest('Замещающий тренер совпадает с тренером занятия');
        const active = await tx.coachSubstitution.findFirst({
          where: { lessonId, status: { not: 'CANCELLED' } },
          select: { id: true },
        });
        if (active) throw AppException.conflict('По занятию уже есть действующая замена');
        // Конфликт расписания замещающего (занятия, пробные, шаблон).
        await this.occupancy.assertFree(tx, [this.candidate(fresh, substitute.id)], {
          excludeLessonIds: [lessonId],
        });
        const created = await tx.coachSubstitution.create({
          data: {
            organizationId: fresh.organizationId,
            branchId: fresh.branchId,
            lessonId,
            replacedCoachId: fresh.coachId,
            substituteCoachId: substitute.id,
            basis: dto.basis,
            requestKey: dto.requestKey ?? null,
            createdById: user.id,
          },
        });
        await tx.lesson.update({ where: { id: lessonId }, data: { coachId: substitute.id } });
        await this.event(tx, created.id, {
          action: 'created',
          to: 'PENDING',
          reason: dto.basis,
          actorId: user.id,
          data: { replacedCoachId: fresh.coachId, substituteCoachId: substitute.id },
        });
        await tx.lessonEvent.create({
          data: {
            lessonId,
            action: 'coach_substituted',
            reason: dto.basis,
            actorId: user.id,
            data: {
              substitutionId: created.id,
              from: fresh.coachId,
              to: substitute.id,
            },
          },
        });
        await recordOutbox(tx, {
          organizationId: fresh.organizationId,
          branchId: fresh.branchId,
          kind: 'COACH_SUBSTITUTED',
          lessonId,
          payload: {
            substitutionId: created.id,
            replacedCoachId: fresh.coachId,
            substituteCoachId: substitute.id,
            // Сумма замены не определена (Q-PAY-04): событие денег не создаёт.
            chargeEffect: 'NONE',
          },
          dedupeKey: `substitution:${created.id}:created`,
        });
        const replaced = await tx.coach.findUnique({
          where: { id: fresh.coachId },
          select: { userId: true },
        });
        const approvers = await usersWithPermission(tx, P.SCHEDULE_SUBSTITUTIONS_APPROVE, {
          id: fresh.branchId,
          organizationId: fresh.organizationId,
        });
        const recipients = [substitute.userId, replaced?.userId, ...approvers].filter(
          (u): u is string => Boolean(u) && u !== user.id,
        );
        await this.notifications.notifyUsers(
          recipients,
          {
            organizationId: fresh.organizationId,
            kind: 'schedule.substitution_assigned',
            title: 'Назначена замена тренера',
            body: `${dateOnly(fresh.date)} ${clock(fresh.startMinute)}: ${dto.basis}`,
            entityType: 'CoachSubstitution',
            entityId: created.id,
            link: `/schedule/substitutions?id=${created.id}`,
            dedupeKey: `substitution:${created.id}:assigned`,
          },
          tx,
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'schedule.substitution_created',
            entityType: 'CoachSubstitution',
            entityId: created.id,
            organizationId: fresh.organizationId,
            branchId: fresh.branchId,
            data: {
              lessonId,
              replacedCoachId: fresh.coachId,
              substituteCoachId: substitute.id,
            },
            client,
          },
          tx,
        );
        return created.id;
      });
    } catch (error) {
      throw SubstitutionsService.mapError(error);
    }
    return this.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Подтверждения
  // ---------------------------------------------------------------------------
  /** Общая часть: блокировка записи, идемпотентность, условия «проведено + отметки». */
  private async confirm(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    party: 'substitute' | 'methodist',
    client: ClientInfo,
  ): Promise<SubstitutionDetail> {
    const row = await this.loadVisible(ctx, id);
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    const isSubstituteUser =
      Boolean(row.substituteCoach.userId) && row.substituteCoach.userId === user.id;
    if (party === 'substitute') {
      if (!ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN, scope) || !isSubstituteUser)
        throw AppException.forbidden('Замену подтверждает замещающий тренер');
    } else {
      if (!ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_APPROVE, scope))
        throw AppException.forbidden('Замену подтверждает методист');
      if (isSubstituteUser)
        throw AppException.forbidden('Замещающий тренер не может подтверждать замену как методист');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockRow(tx, id);
      const cur = await this.load(id, tx);
      if (cur.status === 'CANCELLED') throw AppException.conflict('Замена отменена');
      const already = party === 'substitute' ? cur.substituteConfirmedAt : cur.methodistConfirmedAt;
      if (already) return; // идемпотентный повтор: без новых событий и записей
      if (cur.status !== 'PENDING') throw AppException.conflict('Замена уже подтверждена');
      if (!SubstitutionsService.held(cur))
        throw AppException.conflict('Подтверждение возможно после проведения занятия');
      if (cur.lesson._count.marks === 0)
        throw AppException.conflict('Подтверждение возможно после отметки посещаемости');
      const now = new Date();
      const otherDone =
        party === 'substitute'
          ? cur.methodistConfirmedAt !== null
          : cur.substituteConfirmedAt !== null;
      const final = otherDone;
      await tx.coachSubstitution.update({
        where: { id },
        data:
          party === 'substitute'
            ? { substituteConfirmedAt: now, substituteConfirmedById: user.id }
            : { methodistConfirmedAt: now, methodistConfirmedById: user.id },
      });
      await this.event(tx, id, {
        action: party === 'substitute' ? 'substitute_confirmed' : 'methodist_confirmed',
        from: 'PENDING',
        to: 'PENDING',
        actorId: user.id,
      });
      if (final) {
        await tx.coachSubstitution.update({
          where: { id },
          data: { status: 'CONFIRMED', confirmedAt: now, payrollEligible: true },
        });
        await this.event(tx, id, {
          action: 'confirmed',
          from: 'PENDING',
          to: 'CONFIRMED',
          actorId: user.id,
          data: { payrollEligible: true },
        });
        await recordOutbox(tx, {
          organizationId: cur.organizationId,
          branchId: cur.branchId,
          kind: 'COACH_SUBSTITUTION_CONFIRMED',
          lessonId: cur.lessonId,
          payload: {
            substitutionId: id,
            replacedCoachId: cur.replacedCoachId,
            substituteCoachId: cur.substituteCoachId,
            chargeEffect: 'NONE',
          },
          dedupeKey: `substitution:${id}:confirmed`,
        });
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: `schedule.substitution_${party === 'substitute' ? 'substitute' : 'methodist'}_confirmed`,
          entityType: 'CoachSubstitution',
          entityId: id,
          organizationId: cur.organizationId,
          branchId: cur.branchId,
          data: { lessonId: cur.lessonId, finalized: final },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  confirmAsSubstitute(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.confirm(ctx, user, id, 'substitute', client);
  }

  confirmAsMethodist(ctx: AccessContext, user: RequestUser, id: string, client: ClientInfo) {
    return this.confirm(ctx, user, id, 'methodist', client);
  }

  // ---------------------------------------------------------------------------
  // Отмена (до подтверждения)
  // ---------------------------------------------------------------------------
  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CancelSubstitutionDto,
    client: ClientInfo,
  ): Promise<SubstitutionDetail> {
    const row = await this.loadVisible(ctx, id);
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    if (!ctx.canAccess(P.SCHEDULE_SUBSTITUTIONS_MANAGE, scope))
      throw AppException.forbidden('Отмена замены доступна методисту');
    const reason = dto.reason.trim();
    if (!reason) throw AppException.badRequest('Укажите причину отмены');
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.occupancy.lock(tx, {
          coachIds: [row.replacedCoachId, row.substituteCoachId],
        });
        await this.lockRow(tx, id);
        const cur = await this.load(id, tx);
        if (cur.status === 'CANCELLED') return; // идемпотентно
        if (cur.status === 'CONFIRMED')
          throw AppException.conflict('Подтверждённую замену отменить нельзя');
        const now = new Date();
        await tx.coachSubstitution.update({
          where: { id },
          data: {
            status: 'CANCELLED',
            cancelledAt: now,
            cancelledById: user.id,
            cancelReason: reason,
          },
        });
        // Тренер занятия возвращается заменяемому, если занятие всё ещё у замещающего.
        const lesson = await tx.lesson.findUniqueOrThrow({ where: { id: cur.lessonId } });
        let reverted = false;
        if (lesson.status === 'SCHEDULED' && lesson.coachId === cur.substituteCoachId) {
          await this.occupancy.assertFree(tx, [this.candidate(lesson, cur.replacedCoachId)], {
            excludeLessonIds: [lesson.id],
          });
          await tx.lesson.update({
            where: { id: lesson.id },
            data: { coachId: cur.replacedCoachId },
          });
          reverted = true;
          await tx.lessonEvent.create({
            data: {
              lessonId: lesson.id,
              action: 'coach_substitution_cancelled',
              reason,
              actorId: user.id,
              data: {
                substitutionId: id,
                from: cur.substituteCoachId,
                to: cur.replacedCoachId,
              },
            },
          });
        }
        await this.event(tx, id, {
          action: 'cancelled',
          from: 'PENDING',
          to: 'CANCELLED',
          reason,
          actorId: user.id,
          data: { coachRestored: reverted },
        });
        await recordOutbox(tx, {
          organizationId: cur.organizationId,
          branchId: cur.branchId,
          kind: 'COACH_SUBSTITUTION_CANCELLED',
          lessonId: cur.lessonId,
          payload: { substitutionId: id, coachRestored: reverted, chargeEffect: 'NONE' },
          dedupeKey: `substitution:${id}:cancelled`,
        });
        await this.notifications.notifyUsers(
          [cur.substituteCoach.userId, cur.replacedCoach.userId].filter(
            (u): u is string => Boolean(u) && u !== user.id,
          ),
          {
            organizationId: cur.organizationId,
            kind: 'schedule.substitution_cancelled',
            title: 'Замена тренера отменена',
            body: reason,
            entityType: 'CoachSubstitution',
            entityId: id,
            link: `/schedule/substitutions?id=${id}`,
            dedupeKey: `substitution:${id}:cancelled`,
          },
          tx,
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'schedule.substitution_cancelled',
            entityType: 'CoachSubstitution',
            entityId: id,
            organizationId: cur.organizationId,
            branchId: cur.branchId,
            data: { lessonId: cur.lessonId, coachRestored: reverted, reason },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      throw SubstitutionsService.mapError(error);
    }
    return this.get(ctx, id);
  }
}
