import { Injectable, Logger } from '@nestjs/common';
import {
  PERMISSIONS,
  type TrialAnalyticsResponse,
  type TrialAnalyticsRow,
  type TrialBookingResult,
  type TrialBookingView,
  type LessonView,
  type TrialFeedbackView,
  type SalePaymentResult,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  dateOnly,
  fullName,
  parseDateOnly,
  todayIso,
} from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ServiceSupport } from '../enrollments-services/services/service-support.js';
import {
  NOT_PAID_RESULT,
  SalePaymentRegistry,
} from '../enrollments-services/services/sale-payment.registry.js';
import {
  selectPriceVersion,
  tariffAvailableInBranch,
} from '../enrollments-services/domain/enrollment-rules.js';
import {
  TARIFF_INCLUDE,
  toPriceCandidates,
} from '../enrollments-services/tariffs/tariffs.service.js';
import { TrialBillingRegistry } from './trial-billing.registry.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import { LESSON_LIST_INCLUDE } from './lesson-view.js';
import { LessonsService, person } from './lessons.service.js';
import { OccupancyService, lessonOverlapError } from './occupancy.service.js';
import { RosterService } from './roster.service.js';
import { ScheduleAccess } from './schedule-access.js';
import { recordOutbox } from './schedule-support.js';
import {
  DAY_MS,
  addDays,
  HOUR_MS,
  clock,
  daysBetween,
  feedbackIndicator,
  instantOf,
  isoDayOfWeek,
  todayIn,
  toMinute,
} from './schedule-time.js';
import type {
  ReasonDto,
  TrialAnalyticsQueryDto,
  TrialBookingDto,
  TrialFeedbackDto,
  TrialListQueryDto,
} from './schedule.dto.js';
import { ageCategory, trialMetrics, type FirstSales, type TrialFact } from './trial-metrics.js';

const BOOKING_INCLUDE = {
  child: {
    select: {
      id: true,
      code: true,
      lastName: true,
      firstName: true,
      middleName: true,
      birthDate: true,
    },
  },
  branch: { select: { id: true, name: true } },
  // без `_count.marks`: число отметок в представлении пробного не используется
  lesson: { include: LESSON_LIST_INCLUDE },
  group: {
    select: { id: true, name: true, directionId: true, direction: { select: { name: true } } },
  },
  coach: { select: { id: true, fullName: true, userId: true } },
  responsible: person,
  createdBy: person,
  feedback: { select: { id: true } },
  tariff: { select: { id: true, name: true } },
} satisfies Prisma.TrialBookingInclude;

type BookingRow = Prisma.TrialBookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;

const WEEKDAYS = [
  '',
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
];

/**
 * Пробные занятия (ТЗ 2.1.25–2.1.27): запись существующего ребёнка (в занятие группы или отдельное
 * пробное), обратная связь тренера с историей, задачи и эскалации 24/48 ч, базовая аналитика
 * конверсии в первую продажу. Внутренней CRM-воронки нет — лиды и стадии во внешней CRM.
 */
@Injectable()
export class TrialsService {
  private readonly logger = new Logger(TrialsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly lessons: LessonsService,
    private readonly occupancy: OccupancyService,
    private readonly roster: RosterService,
    private readonly systemTasks: SystemTasksService,
    private readonly notifications: NotificationsService,
    private readonly support: ServiceSupport,
    private readonly billing: TrialBillingRegistry,
    private readonly salePayments: SalePaymentRegistry,
  ) {}

  private async adminHours(organizationId: string) {
    const s = await this.prisma.organizationTaskSettings.findUnique({ where: { organizationId } });
    return {
      admin: s?.trialFeedbackAdminHours ?? 24,
      escalation: s?.trialFeedbackEscalationHours ?? 48,
      windowDays: s?.trialConversionWindowDays ?? 30,
      supervisorUserId: s?.supervisorUserId ?? null,
    };
  }

  private toView(
    row: BookingRow,
    overdueHours: number,
    lesson: LessonView,
    now = new Date(),
  ): TrialBookingView {
    return {
      id: row.id,
      child: { id: row.child.id, fullName: fullName(row.child), code: row.child.code },
      branch: row.branch,
      lesson,
      group: row.group ? { id: row.group.id, name: row.group.name } : null,
      coach: { id: row.coach.id, fullName: row.coach.fullName },
      responsible: row.responsible,
      status: row.status,
      attempt: row.attempt,
      comment: row.comment,
      cancelReason: row.cancelReason,
      feedback:
        row.status === 'CANCELLED' || row.status === 'NO_SHOW' || row.lesson.endsAt > now
          ? row.feedback
            ? 'FILLED'
            : 'NONE'
          : feedbackIndicator(row.feedback !== null, row.lesson.endsAt, overdueHours, now),
      tariff: row.tariff,
      price: row.price ? row.price.toFixed(2) : null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * Тариф «Пробное» и снимок цены (Замечания 1.5): тариф действует на территории филиала и имеет
   * цену на сегодня. Явный tariffId проверяется; иначе — единственный подходящий. Нулевая цена не
   * подставляется: нет тарифа или цены — запись отклоняется.
   */
  private async resolveTrialTariff(
    branch: { id: string; city: string | null },
    tariffId: string | null | undefined,
  ) {
    const rows = await this.prisma.tariff.findMany({
      where: { status: 'ACTIVE', category: 'TRIAL', ...(tariffId ? { id: tariffId } : {}) },
      include: TARIFF_INCLUDE,
    });
    const today = todayIso();
    const applicable = rows.flatMap((t) => {
      if (
        !tariffAvailableInBranch(
          {
            territory: t.territory,
            territoryCity: t.territoryCity,
            branchIds: t.branches.map((b) => b.branch.id),
          },
          branch,
        )
      )
        return [];
      const version = selectPriceVersion(
        toPriceCandidates(t).filter((v) => !v.coachCategoryId),
        branch,
        today,
      );
      return version ? [{ tariff: t, version }] : [];
    });
    if (applicable.length === 0)
      throw AppException.badRequest(
        'Для пробного занятия в этом филиале не задан тариф «Пробное» с ценой',
      );
    if (applicable.length > 1) throw AppException.badRequest('Выберите тариф пробного занятия');
    return applicable[0]!;
  }

  /** Праздничный день справочника организации закрыт для записи на пробное (Р1). */
  async assertNotHoliday(organizationId: string, date: string) {
    const holiday = await this.prisma.schoolHoliday.findFirst({
      where: { organizationId, date: parseDateOnly(date), archivedAt: null },
      select: { name: true },
    });
    if (holiday)
      throw AppException.badRequest(
        `${date.split('-').reverse().join('.')} — праздничный день («${holiday.name}»): запись на пробное невозможна`,
      );
  }

  private async loadBooking(ctx: AccessContext, id: string) {
    const row = await this.prisma.trialBooking.findUnique({
      where: { id },
      include: BOOKING_INCLUDE,
    });
    if (!row) throw AppException.notFound('Запись на пробное не найдена');
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    const lessonOwner = { ...scope, coach: { userId: row.coach.userId } };
    if (
      !ctx.canAccess(PERMISSIONS.TRIALS_READ, scope) &&
      !ScheduleAccess.canFeedback(ctx, lessonOwner) &&
      !ScheduleAccess.canReadLesson(ctx, lessonOwner)
    )
      throw AppException.notFound('Запись на пробное не найдена');
    return row;
  }

  async get(ctx: AccessContext, id: string): Promise<TrialBookingView> {
    const row = await this.loadBooking(ctx, id);
    const lessons = await this.lessons.viewsWithAttendance([row.lesson]);
    return this.toView(
      row,
      (await this.adminHours(row.organizationId)).admin,
      lessons.get(row.lesson.id)!,
    );
  }

  async list(ctx: AccessContext, q: TrialListQueryDto): Promise<TrialBookingView[]> {
    const scope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.TRIALS_READ);
    const own = ScheduleAccess.branchWhere(ctx, PERMISSIONS.TRIALS_FEEDBACK_OWN);
    if (!scope && !own) throw AppException.forbidden();
    const rows = await this.prisma.trialBooking.findMany({
      where: {
        AND: [
          {
            OR: [
              ...(scope ? [{ branch: scope }] : []),
              ...(own ? [{ branch: own, coach: { userId: ctx.userId } }] : []),
            ],
          },
          q.branchId ? { branchId: q.branchId } : {},
          q.childId ? { childId: q.childId } : {},
          q.coachId ? { coachId: q.coachId } : {},
          q.status ? { status: q.status } : {},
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
        ],
      },
      include: BOOKING_INCLUDE,
      orderBy: { lesson: { startsAt: 'desc' } },
      take: 300,
    });
    const hours = new Map<string, number>();
    for (const r of rows)
      if (!hours.has(r.organizationId))
        hours.set(r.organizationId, (await this.adminHours(r.organizationId)).admin);
    const lessons = await this.lessons.viewsWithAttendance(rows.map((r) => r.lesson));
    return rows.map((r) =>
      this.toView(r, hours.get(r.organizationId) ?? 24, lessons.get(r.lesson.id)!),
    );
  }

  // ---------------------------------------------------------------------------
  // Запись на пробное (ТЗ 2.1.25)
  // ---------------------------------------------------------------------------
  async book(
    ctx: AccessContext,
    user: RequestUser,
    dto: TrialBookingDto,
    client: ClientInfo,
  ): Promise<TrialBookingResult> {
    const child = await this.prisma.child.findUnique({
      where: { id: dto.childId },
      select: { id: true, organizationId: true, archivedAt: true, status: true },
    });
    if (!child || child.archivedAt) throw AppException.badRequest('Ребёнок не найден или в архиве');
    const requestKey = dto.requestKey ?? null;
    if (requestKey) {
      // П2: повтор той же формы возвращает прежнюю запись (и не создаёт вторую оплату).
      const prior = await this.prisma.trialBooking.findUnique({
        where: { childId_requestKey: { childId: child.id, requestKey } },
        select: { id: true, organizationId: true, branchId: true },
      });
      if (prior) {
        // Доступ к записи проверяется до выдачи прежнего результата (в т.ч. сведений об оплате).
        this.assertReplayAccess(ctx, prior);
        return this.finishBooking(ctx, user, prior.id, true, dto, client);
      }
    }
    let branchId: string;
    let lessonId: string | null = dto.lessonId ?? null;
    let bookingDate: string | null = dto.date ?? null;
    if (lessonId) {
      const lesson = await this.prisma.lesson.findUnique({
        where: { id: lessonId },
        include: { group: { select: { status: true, capacity: true } } },
      });
      if (!lesson) throw AppException.notFound('Занятие не найдено');
      branchId = lesson.branchId;
      bookingDate = dateOnly(lesson.date);
      if (!lesson.groupId || (lesson.kind !== 'REGULAR' && lesson.kind !== 'ADDITIONAL'))
        throw AppException.badRequest('Пробное в занятии возможно только для занятия группы');
      if (lesson.group?.status !== 'ACTIVE') throw AppException.badRequest('Группа в архиве');
    } else {
      if (
        !dto.branchId ||
        !dto.coachId ||
        !dto.hallId ||
        !dto.date ||
        !dto.startTime ||
        !dto.endTime
      )
        throw AppException.badRequest(
          'Выберите занятие группы или укажите филиал, тренера, зал, дату и время пробного',
        );
      branchId = dto.branchId;
    }
    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { id: true, organizationId: true, status: true, timeZone: true, city: true },
    });
    if (
      !branch ||
      !ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, { organizationId: branch.organizationId, branchId })
    )
      throw AppException.forbidden('Нет прав на запись на пробное в этом филиале');
    if (child.organizationId !== branch.organizationId)
      throw AppException.badRequest('Ребёнок относится к другой организации');
    // Доработки 17.12.2026, Р1: на праздничные дни справочника запись на пробное закрыта (и на
    // занятие группы, и на отдельное пробное на произвольную дату). На начисления не влияет.
    if (bookingDate) await this.assertNotHoliday(branch.organizationId, bookingDate);
    if (dto.responsibleUserId) {
      const responsible = await this.prisma.user.findFirst({
        where: { id: dto.responsibleUserId, status: 'ACTIVE' },
      });
      if (!responsible) throw AppException.badRequest('Ответственный сотрудник не найден');
    }
    const trial = await this.resolveTrialTariff(branch, dto.tariffId);
    if (dto.payment) {
      // Оплата принимается только по платному пробному; ошибки ввода — до записи.
      if (!trial.version.amount.gt(0))
        throw AppException.badRequest('Пробное бесплатное: оплата при записи не принимается');
      const handler = this.salePayments.handler;
      if (!handler)
        throw AppException.conflict(
          'Финансовый модуль не подключён — оплата при записи недоступна',
        );
      await handler.preflight(ctx, {
        childId: child.id,
        branchId: branch.id,
        payment: dto.payment,
      });
    }
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        let coachId: string;
        let groupId: string | null = null;
        if (lessonId) {
          const lesson = await tx.lesson.findUniqueOrThrow({
            where: { id: lessonId },
            include: { group: { select: { capacity: true } } },
          });
          await this.occupancy.lock(tx, { hallIds: [lesson.hallId] });
          if (lesson.status !== 'SCHEDULED' || lesson.endsAt <= new Date())
            throw AppException.conflict('Занятие уже прошло, отменено или перенесено');
          // Вместимость: действующие записи на дату + активные записи на пробное (ТЗ 2.1.19, 2.1.25).
          const roster = (await this.roster.expected(tx, [lesson])).get(lesson.id) ?? [];
          if (roster.some((r) => r.childId === child.id))
            throw AppException.conflict('Ребёнок уже записан на это занятие');
          const capacity = lesson.group?.capacity ?? 0;
          if (roster.length >= capacity)
            throw AppException.conflict(
              `В группе нет свободных мест на это занятие (${roster.length} из ${capacity})`,
            );
          coachId = lesson.coachId;
          groupId = lesson.groupId;
        } else {
          await this.lessons.assertHallAndCoach(branch, dto.hallId!, dto.coachId!);
          const startMinute = toMinute(dto.startTime!);
          const endMinute = toMinute(dto.endTime!);
          if (endMinute <= startMinute)
            throw AppException.badRequest('Время окончания должно быть позже начала');
          const c = {
            branchId: branch.id,
            hallId: dto.hallId!,
            coachId: dto.coachId!,
            date: dto.date!,
            startMinute,
            endMinute,
            startsAt: instantOf(dto.date!, startMinute, branch.timeZone),
            endsAt: instantOf(dto.date!, endMinute, branch.timeZone),
          };
          if (c.startsAt <= new Date()) throw AppException.badRequest('Время пробного уже прошло');
          await this.occupancy.lock(tx, { hallIds: [c.hallId], coachIds: [c.coachId] });
          await this.occupancy.assertFree(tx, [c], { checkHallAvailability: true });
          const lesson = await tx.lesson.create({
            data: {
              organizationId: branch.organizationId,
              branchId: branch.id,
              hallId: c.hallId,
              coachId: c.coachId,
              kind: 'TRIAL',
              date: parseDateOnly(c.date),
              startMinute,
              endMinute,
              startsAt: c.startsAt,
              endsAt: c.endsAt,
              createdById: user.id,
            },
          });
          await tx.lessonEvent.create({
            data: {
              lessonId: lesson.id,
              action: 'created',
              toStatus: 'SCHEDULED',
              actorId: user.id,
              data: { kind: 'TRIAL' },
            },
          });
          lessonId = lesson.id;
          coachId = c.coachId;
        }
        const previous = await tx.trialBooking.count({
          where: { childId: child.id, status: { not: 'CANCELLED' } },
        });
        const booking = await tx.trialBooking.create({
          data: {
            organizationId: branch.organizationId,
            branchId: branch.id,
            childId: child.id,
            lessonId: lessonId!,
            groupId,
            coachId,
            responsibleUserId: dto.responsibleUserId ?? user.id,
            attempt: previous + 1,
            comment: dto.comment || null,
            tariffId: trial.tariff.id,
            priceVersionId: trial.version.id,
            price: trial.version.amount,
            requestKey,
            createdById: user.id,
          },
        });
        // Замечания 1.5: ребёнок из «Холодной базы» при записи на пробное получает статус «Пробное».
        const fresh = await tx.child.findUniqueOrThrow({
          where: { id: child.id },
          select: { status: true },
        });
        if (fresh.status === 'COLD')
          await this.support.setChildStatus(tx, {
            child,
            to: 'TRIAL',
            reason: 'Запись на пробное занятие',
            user,
            client,
            branchId: branch.id,
          });
        // Платная запись без финансового модуля сохранена быть не может: иначе нет начисления.
        if (trial.version.amount.gt(0)) {
          if (!this.billing.handler)
            throw AppException.conflict(
              'Финансовый модуль не подключён — запись на платное пробное невозможна',
            );
          await this.billing.handler.onBooked(tx, booking.id, user.id);
        } else await this.billing.handler?.onBooked(tx, booking.id, user.id);
        // Ребёнок виден МОПу филиала с момента записи (ТЗ 2.1.25): прикрепление к филиалу.
        await tx.childBranch.createMany({
          data: [
            {
              childId: child.id,
              branchId: branch.id,
              organizationId: branch.organizationId,
              createdById: user.id,
            },
          ],
          skipDuplicates: true,
        });
        await tx.lessonEvent.create({
          data: {
            lessonId: lessonId!,
            action: 'trial_booked',
            actorId: user.id,
            data: { bookingId: booking.id, childId: child.id, attempt: previous + 1 },
          },
        });
        await recordOutbox(tx, {
          organizationId: branch.organizationId,
          branchId: branch.id,
          kind: 'TRIAL_BOOKED',
          lessonId,
          childId: child.id,
          payload: { bookingId: booking.id, attempt: previous + 1 },
          dedupeKey: `trial:${booking.id}:booked`,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'trial.booked',
            entityType: 'TrialBooking',
            entityId: booking.id,
            organizationId: branch.organizationId,
            branchId: branch.id,
            data: { childId: child.id, lessonId, attempt: previous + 1 },
            client,
          },
          tx,
        );
        return booking.id;
      });
      return await this.finishBooking(ctx, user, id, false, dto, client);
    } catch (error) {
      if (
        requestKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Гонка двух одинаковых отправок (уникальный индекс child_id + request_key).
        const prior = await this.prisma.trialBooking.findUnique({
          where: { childId_requestKey: { childId: child.id, requestKey } },
          select: { id: true, organizationId: true, branchId: true },
        });
        if (prior) {
          this.assertReplayAccess(ctx, prior);
          return this.finishBooking(ctx, user, prior.id, true, dto, client);
        }
      }
      if (String((error as { message?: string })?.message).includes('trial_bookings_active_uniq'))
        throw AppException.conflict('Ребёнок уже записан на это занятие');
      throw lessonOverlapError(error) ?? error;
    }
  }

  private assertReplayAccess(ctx: AccessContext, b: { organizationId: string; branchId: string }) {
    if (!ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, b))
      throw AppException.forbidden('Нет прав на запись на пробное в этом филиале');
  }

  /** П2: оплата (если блок передан) после сохранения записи; запись оплатой не откатывается. */
  private async finishBooking(
    ctx: AccessContext,
    user: RequestUser,
    bookingId: string,
    duplicate: boolean,
    dto: TrialBookingDto,
    client: ClientInfo,
  ): Promise<TrialBookingResult> {
    const handler = this.salePayments.handler;
    let paymentResult: SalePaymentResult = NOT_PAID_RESULT;
    if (handler && dto.payment)
      paymentResult = await handler.payForTrial(
        ctx,
        user,
        { bookingId, payment: dto.payment },
        client,
      );
    else if (handler && duplicate) paymentResult = await handler.existingResult(ctx, { bookingId });
    return { ...(await this.get(ctx, bookingId)), duplicate, paymentResult };
  }

  async cancel(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: ReasonDto,
    client: ClientInfo,
  ) {
    const row = await this.loadBooking(ctx, id);
    if (
      !ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.forbidden();
    if (row.status !== 'BOOKED')
      throw AppException.conflict('Отменить можно только действующую запись');
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.trialBooking.updateMany({
        where: { id, status: 'BOOKED' },
        data: { status: 'CANCELLED', cancelReason: dto.reason },
      });
      if (updated.count === 0) throw AppException.conflict('Запись уже изменена');
      if (row.price?.gt(0) && !this.billing.handler)
        throw AppException.conflict(
          'Финансовый модуль не подключён — отмена платной записи невозможна',
        );
      await this.billing.handler?.onCancelled(tx, id, user.id, dto.reason);
      // Отдельное пробное занятие без других записей освобождает зал и тренера.
      if (row.lesson.kind === 'TRIAL') {
        const others = await tx.trialBooking.count({
          where: { lessonId: row.lessonId, status: { not: 'CANCELLED' } },
        });
        if (others === 0)
          await tx.lesson.updateMany({
            where: { id: row.lessonId, status: 'SCHEDULED' },
            data: {
              status: 'CANCELLED',
              cancelKind: 'OTHER',
              cancelReason: `Запись отменена: ${dto.reason}`,
            },
          });
      }
      await tx.lessonEvent.create({
        data: {
          lessonId: row.lessonId,
          action: 'trial_cancelled',
          reason: dto.reason,
          actorId: user.id,
          data: { bookingId: id },
        },
      });
      await recordOutbox(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: 'TRIAL_CANCELLED',
        lessonId: row.lessonId,
        childId: row.childId,
        payload: { bookingId: id, reason: dto.reason },
        dedupeKey: `trial:${id}:cancelled`,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'trial.cancelled',
          entityType: 'TrialBooking',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { reason: dto.reason },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Обратная связь тренера (ТЗ 2.1.21, 2.1.26)
  // ---------------------------------------------------------------------------
  async feedback(ctx: AccessContext, id: string): Promise<TrialFeedbackView> {
    const row = await this.loadBooking(ctx, id);
    const fb = await this.prisma.trialFeedback.findUnique({
      where: { trialBookingId: id },
      include: {
        author: person,
        revisions: { orderBy: { version: 'desc' }, include: { author: person } },
      },
    });
    const hours = await this.adminHours(row.organizationId);
    const owner = {
      organizationId: row.organizationId,
      branchId: row.branchId,
      coach: { userId: row.coach.userId },
    };
    return {
      bookingId: id,
      indicator: feedbackIndicator(fb !== null, row.lesson.endsAt, hours.admin),
      dueAt: new Date(row.lesson.endsAt.getTime() + hours.admin * HOUR_MS).toISOString(),
      feedback: fb
        ? {
            id: fb.id,
            comment: fb.comment,
            recommendations: fb.recommendations,
            version: fb.version,
            author: fb.author,
            createdAt: fb.createdAt.toISOString(),
            updatedAt: fb.updatedAt.toISOString(),
          }
        : null,
      revisions: (fb?.revisions ?? []).map((r) => ({
        version: r.version,
        comment: r.comment,
        recommendations: r.recommendations,
        reason: r.reason,
        author: r.author,
        createdAt: r.createdAt.toISOString(),
      })),
      canEdit:
        row.status !== 'CANCELLED' &&
        row.lesson.startsAt <= new Date() &&
        ScheduleAccess.canFeedback(ctx, owner),
    };
  }

  async saveFeedback(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TrialFeedbackDto,
    client: ClientInfo,
  ): Promise<TrialFeedbackView> {
    const row = await this.loadBooking(ctx, id);
    const owner = {
      organizationId: row.organizationId,
      branchId: row.branchId,
      coach: { userId: row.coach.userId },
    };
    if (!ScheduleAccess.canFeedback(ctx, owner))
      throw AppException.forbidden('Обратную связь заполняет тренер занятия или администратор');
    if (row.status === 'CANCELLED') throw AppException.conflict('Запись на пробное отменена');
    if (row.lesson.startsAt > new Date())
      throw AppException.conflict('Обратная связь заполняется после пробного занятия');
    const comment = dto.comment.trim();
    if (!comment) throw AppException.badRequest('Заполните комментарий тренера');
    const recommendations = dto.recommendations?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.trialFeedback.findUnique({ where: { trialBookingId: id } });
      let feedbackId: string;
      let version: number;
      if (current) {
        if (!dto.reason?.trim())
          throw AppException.badRequest('Укажите причину изменения обратной связи');
        if (dto.expectedVersion && dto.expectedVersion !== current.version)
          throw AppException.conflict('Обратную связь уже изменил другой пользователь');
        const updated = await tx.trialFeedback.updateMany({
          where: { id: current.id, version: current.version },
          data: { comment, recommendations, version: { increment: 1 }, authorId: user.id },
        });
        if (updated.count === 0)
          throw AppException.conflict('Обратную связь уже изменил другой пользователь');
        feedbackId = current.id;
        version = current.version + 1;
      } else {
        const created = await tx.trialFeedback.create({
          data: { trialBookingId: id, comment, recommendations, authorId: user.id },
        });
        feedbackId = created.id;
        version = 1;
      }
      await tx.trialFeedbackRevision.create({
        data: {
          feedbackId,
          version,
          comment,
          recommendations,
          reason: dto.reason?.trim() || null,
          authorId: user.id,
        },
      });
      // Обязательные данные заполнены — задача закрывается автоматически (ТЗ 2.1.26).
      await this.systemTasks.close(`trial-feedback:${id}`, 'Обратная связь заполнена', user.id, tx);
      await recordOutbox(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: 'TRIAL_FEEDBACK_SAVED',
        lessonId: row.lessonId,
        childId: row.childId,
        payload: { bookingId: id, version },
        dedupeKey: `trial:${id}:feedback:${version}`,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: current ? 'trial.feedback_updated' : 'trial.feedback_created',
          entityType: 'TrialBooking',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { version, reason: dto.reason ?? null },
          client,
        },
        tx,
      );
    });
    return this.feedback(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Задача тренеру и эскалации 24/48 ч (ТЗ 2.1.26): BullMQ, идемпотентно
  // ---------------------------------------------------------------------------
  /**
   * Холодная база (Замечания 1.5, Q-CF-07; ТЗ 2.1.9): ребёнок в статусе «Пробное», у которого дата
   * последнего пробного (не отменённого) + N дней (организация, по умолчанию 10) уже прошла, а услуга
   * после пробного не оформлялась, переводится в «Холодную базу». Идемпотентно: статус и условия
   * перепроверяются в транзакции, повтор ничего не меняет.
   */
  async runColdBase(today = todayIso()) {
    const candidates = await this.prisma.child.findMany({
      where: { status: 'TRIAL', archivedAt: null },
      select: { id: true, organizationId: true },
    });
    const settings = new Map<string, number>();
    let moved = 0;
    for (const child of candidates) {
      if (!settings.has(child.organizationId)) {
        const row = await this.prisma.organizationTaskSettings.findUnique({
          where: { organizationId: child.organizationId },
          select: { trialColdAfterDays: true },
        });
        settings.set(child.organizationId, row?.trialColdAfterDays ?? 10);
      }
      const days = settings.get(child.organizationId) as number;
      const did = await this.prisma.$transaction(async (tx) => {
        const current = await tx.child.findUnique({
          where: { id: child.id },
          select: { status: true },
        });
        if (current?.status !== 'TRIAL') return false;
        const last = await tx.trialBooking.findFirst({
          where: { childId: child.id, status: { not: 'CANCELLED' } },
          orderBy: { lesson: { date: 'desc' } },
          select: { lesson: { select: { date: true, startsAt: true } }, branchId: true },
        });
        if (!last) return false;
        const limit = new Date(last.lesson.date.getTime() + days * DAY_MS);
        if (dateOnly(limit) >= today) return false;
        const services = await tx.childService.count({
          where: { childId: child.id, createdAt: { gte: last.lesson.startsAt } },
        });
        if (services > 0) return false;
        await tx.child.update({ where: { id: child.id }, data: { status: 'COLD' } });
        await tx.childStatusHistory.create({
          data: {
            childId: child.id,
            previousStatus: 'TRIAL',
            newStatus: 'COLD',
            reason: `Автоматически: после пробного занятия прошло более ${days} дн. без абонемента`,
            changedById: null,
          },
        });
        await this.audit.record(
          {
            actorUserId: null,
            action: 'child.status_changed',
            entityType: 'Child',
            entityId: child.id,
            organizationId: child.organizationId,
            branchId: last.branchId,
            data: {
              status: { from: 'TRIAL', to: 'COLD' },
              automatic: true,
              reason: 'trial_cold_after_days',
            },
          },
          tx,
        );
        return true;
      });
      if (did) moved++;
    }
    return { moved };
  }

  async runControl(now = new Date()) {
    let tasks = 0;
    let notices = 0;
    let closed = 0;
    const since = new Date(now.getTime() - 14 * DAY_MS);
    const rows = await this.prisma.trialBooking.findMany({
      where: {
        status: { in: ['BOOKED', 'ATTENDED', 'NO_SHOW'] },
        lesson: { status: 'SCHEDULED', endsAt: { gte: since, lte: now } },
      },
      include: {
        feedback: { select: { id: true } },
        lesson: { include: { group: { select: { name: true } } } },
        coach: { select: { fullName: true, userId: true } },
        child: { select: { lastName: true, firstName: true, middleName: true } },
        branch: { select: { administratorId: true } },
      },
    });
    const settingsCache = new Map<string, Awaited<ReturnType<TrialsService['adminHours']>>>();
    for (const b of rows) {
      const key = `trial-feedback:${b.id}`;
      if (b.feedback) {
        if (await this.systemTasks.close(key, 'Обратная связь заполнена', null)) closed++;
        continue;
      }
      if (b.status === 'NO_SHOW') {
        if (await this.systemTasks.close(key, 'Ребёнок не пришёл на пробное', null)) closed++;
        continue;
      }
      let s = settingsCache.get(b.organizationId);
      if (!s) {
        s = await this.adminHours(b.organizationId);
        settingsCache.set(b.organizationId, s);
      }
      const child = fullName(b.child);
      const when = `${dateOnly(b.lesson.date)} ${clock(b.lesson.startMinute)}`;
      const task = await this.systemTasks.ensure({
        sourceKey: key,
        organizationId: b.organizationId,
        branchId: b.branchId,
        kind: 'TRIAL_FEEDBACK',
        title: `Обратная связь после пробного: ${child}, ${when}`,
        basis: 'Заполните обратную связь после пробного занятия для отдела продаж (ТЗ 2.1.26)',
        assigneeId: b.coach.userId,
        dueAt: new Date(b.lesson.endsAt.getTime() + s.admin * HOUR_MS),
        childId: b.childId,
        lessonId: b.lessonId,
      });
      if (task.created) tasks++;
      const elapsed = now.getTime() - b.lesson.endsAt.getTime();
      const base = {
        organizationId: b.organizationId,
        entityType: 'TrialBooking',
        entityId: b.id,
        childId: b.childId,
        link: `/trials?booking=${b.id}`,
      };
      if (elapsed >= s.admin * HOUR_MS)
        notices += await this.notifications.notifyUsers(
          [b.responsibleUserId, b.branch.administratorId].filter(Boolean) as string[],
          {
            ...base,
            kind: 'trial.feedback_overdue',
            title: `Нет обратной связи после пробного ${s.admin} ч`,
            body: `${child}, ${when}, тренер ${b.coach.fullName}`,
            dedupeKey: `trial:${b.id}:feedback:admin`,
          },
        );
      if (elapsed >= s.escalation * HOUR_MS && s.supervisorUserId)
        notices += await this.notifications.notifyUsers([s.supervisorUserId], {
          ...base,
          kind: 'trial.feedback_escalation',
          title: `Эскалация: нет обратной связи ${s.escalation} ч`,
          body: `${child}, ${when}, тренер ${b.coach.fullName}`,
          dedupeKey: `trial:${b.id}:feedback:head`,
        });
    }
    if (tasks || notices || closed)
      this.logger.log(`Пробные: задач ${tasks}, уведомлений ${notices}, закрыто ${closed}`);
    return { checked: rows.length, tasks, notices, closed };
  }

  // ---------------------------------------------------------------------------
  // Аналитика (ТЗ 2.1.27)
  // ---------------------------------------------------------------------------
  async analytics(ctx: AccessContext, q: TrialAnalyticsQueryDto): Promise<TrialAnalyticsResponse> {
    if (q.from > q.to) throw AppException.badRequest('Начало периода позже окончания');
    if (daysBetween(q.from, q.to) > 366)
      throw AppException.badRequest('Период аналитики — не более года');
    const scope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.TRIALS_ANALYTICS_READ);
    if (!scope) throw AppException.forbidden();
    const rows = await this.prisma.trialBooking.findMany({
      where: {
        branch: scope,
        lesson: { date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) } },
        ...(q.branchId ? { branchId: q.branchId } : {}),
        ...(q.coachId ? { coachId: q.coachId } : {}),
        ...(q.groupId ? { groupId: q.groupId } : {}),
        ...(q.directionId ? { group: { directionId: q.directionId } } : {}),
        ...(q.responsibleUserId ? { responsibleUserId: q.responsibleUserId } : {}),
      },
      include: BOOKING_INCLUDE,
    });
    const now = new Date();
    // ПО1 (ADR-088): «проведено» — по единому правилу (отмечены все дети состава), а не по времени.
    const held = await this.roster.heldLessonIds(
      this.prisma,
      rows
        .filter((r) => r.lesson.status === 'SCHEDULED' && r.lesson.endsAt <= now)
        .map((r) => r.lessonId),
      now,
    );
    const orgIds = [...new Set(rows.map((r) => r.organizationId))];
    const windowDays = orgIds.length === 1 ? (await this.adminHours(orgIds[0]!)).windowDays : 30;
    const sales = await this.prisma.serviceSale.findMany({
      where: {
        childId: { in: [...new Set(rows.map((r) => r.childId))] },
        saleType: 'FIRST_SALE',
        // Грубая нижняя граница с запасом в сутки: начало местного дня (UTC+5…) раньше полуночи UTC.
        // Точное сравнение — по местной дате продажи в trialMetrics.
        soldAt: { gte: new Date(`${addDays(q.from, -1)}T00:00:00Z`) },
      },
      select: { childId: true, soldAt: true, branch: { select: { timeZone: true } } },
    });
    const firstSales = new Map<string, string[]>();
    for (const s of sales)
      firstSales.set(s.childId, [
        ...(firstSales.get(s.childId) ?? []),
        todayIn(s.branch?.timeZone ?? 'Asia/Almaty', s.soldAt),
      ]);
    const facts = rows.map((r) => ({
      row: r,
      fact: {
        bookingId: r.id,
        childId: r.childId,
        lessonId: r.lessonId,
        status: r.status,
        lessonDate: dateOnly(r.lesson.date),
        lessonHeld: held.has(r.lessonId),
      } satisfies TrialFact,
    }));
    const by = (keyOf: (r: BookingRow) => [string, string]): TrialAnalyticsRow[] => {
      const groups = new Map<string, { label: string; facts: TrialFact[] }>();
      for (const { row, fact } of facts) {
        const [key, label] = keyOf(row);
        const g = groups.get(key) ?? { label, facts: [] };
        g.facts.push(fact);
        groups.set(key, g);
      }
      return [...groups.entries()]
        .map(([key, g]) => ({
          key,
          label: g.label,
          ...trialMetrics(g.facts, firstSales as FirstSales, windowDays),
        }))
        .sort((a, b) => b.bookings - a.bookings || a.label.localeCompare(b.label, 'ru'));
    };
    return {
      period: { from: q.from, to: q.to },
      totals: trialMetrics(
        facts.map((f) => f.fact),
        firstSales,
        windowDays,
      ),
      byBranch: by((r) => [r.branch.id, r.branch.name]),
      byCoach: by((r) => [r.coach.id, r.coach.fullName]),
      byGroup: by((r) => [r.group?.id ?? 'none', r.group?.name ?? 'Отдельное пробное']),
      byDirection: by((r) => [
        r.group?.directionId ?? 'none',
        r.group?.direction.name ?? 'Без направления',
      ]),
      byResponsible: by((r) => [
        r.responsible?.id ?? 'none',
        r.responsible?.fullName ?? 'Не указан',
      ]),
      byAge: by((r) => {
        const cat = ageCategory(dateOnly(r.child.birthDate), dateOnly(r.lesson.date));
        return [cat, cat];
      }),
      byWeekday: by((r) => {
        const d = isoDayOfWeek(dateOnly(r.lesson.date));
        return [String(d), WEEKDAYS[d] ?? ''];
      }),
      byTime: by((r) => {
        const h = clock(Math.floor(r.lesson.startMinute / 60) * 60);
        return [h, `с ${h}`];
      }),
      formula: {
        numerator:
          'Уникальные дети с первой платной продажей (тип «Первая продажа») в окне после посещённого пробного',
        denominator: 'Уникальные дети с посещённым пробным занятием в периоде',
        windowDays,
        windowAgreed: false,
        repeatTrials:
          'Повторные пробные: ребёнок учитывается один раз, от первого посещённого пробного периода; продажа до пробного не засчитывается',
      },
      notConnected: [
        'Причина ухода и срок обучения на момент ухода — модуль «Аналитика» (этап 5)',
        'Выручка первой продажи — модуль «Финансы»',
      ],
    };
  }
}
