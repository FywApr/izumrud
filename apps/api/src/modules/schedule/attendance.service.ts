import { Injectable, Logger } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  ATTENDANCE_STATUS_LABELS,
  LESSON_KIND_LABELS,
  PERMISSIONS,
  TIMESHEET_STATUS_LABELS,
  type AttendanceChangeView,
  type AttendanceStatus,
  type LessonKind,
  type LessonRoster,
  type LessonStatus,
  type RosterRow,
  type TimesheetCellStatus,
  type TimesheetResponse,
  type TimesheetRow,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, fullName, parseDateOnly } from '../children-parents/shared/normalize.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import {
  LESSON_LIST_INCLUDE,
  lessonTitle,
  owned,
  toLessonView,
  withMarkCounts,
  type LessonRow,
} from './lesson-view.js';
import { LessonsService, person } from './lessons.service.js';
import { RosterService, type RosterEntry } from './roster.service.js';
import { ScheduleAccess } from './schedule-access.js';
import { recordOutbox } from './schedule-support.js';
import {
  DAY_MS,
  MAX_RANGE_DAYS,
  addDays,
  attendanceDueAt,
  clock,
  daysBetween,
  displayStatus,
  feedbackIndicator,
  todayIn,
} from './schedule-time.js';
import type {
  AttendanceHistoryQueryDto,
  AttendanceMarkDto,
  TimesheetQueryDto,
} from './schedule.dto.js';

const CHILD_SELECT = {
  id: true,
  code: true,
  lastName: true,
  firstName: true,
  middleName: true,
} as const;

/** Насколько далеко назад фоновая проверка ищет незаполненные занятия, дней. */
const CONTROL_LOOKBACK_DAYS = 14;

/**
 * Посещаемость (ТЗ 2.1.21, 2.1.24, 2.1.28):
 *  - список детей — по действующим услугам и выбранным дням на дату занятия, без дублей;
 *  - отметка каждого ребёнка отдельно (массовой отметки нет намеренно);
 *  - каждая правка — прежнее и новое значение, автор, время, причина (append-only);
 *  - медицинский допуск — только предупреждение, отметка не блокируется;
 *  - отметки не запускают перерасчёт; события — в исходящий журнал для модуля «Финансы».
 */
@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly lessons: LessonsService,
    private readonly roster: RosterService,
    private readonly systemTasks: SystemTasksService,
    private readonly notifications: NotificationsService,
  ) {}

  private markable(row: LessonRow, now = new Date()): string | null {
    if (row.status === 'CANCELLED') return 'Занятие отменено — отметки не ведутся';
    if (row.status === 'HOLIDAY') return 'Праздник — занятие не проводится';
    if (row.status === 'RESCHEDULED') return 'Занятие перенесено — отметки ведутся в новом занятии';
    const today = todayIn(row.branch.timeZone, now);
    if (dateOnly(row.date) > today) return 'Отметить посещаемость можно в день занятия';
    return null;
  }

  private async settings(organizationId: string) {
    const s = await this.prisma.organizationTaskSettings.findUnique({ where: { organizationId } });
    return {
      attendanceDueTime: s?.attendanceDueTime ?? '23:59',
      seniorCoachUserId: s?.seniorCoachUserId ?? null,
      supervisorUserId: s?.supervisorUserId ?? null,
      trialFeedbackAdminHours: s?.trialFeedbackAdminHours ?? 24,
      trialFeedbackEscalationHours: s?.trialFeedbackEscalationHours ?? 48,
    };
  }

  // ---------------------------------------------------------------------------
  // Список детей занятия
  // ---------------------------------------------------------------------------
  async rosterOf(ctx: AccessContext, lessonId: string): Promise<LessonRoster> {
    const row = await this.lessons.loadReadable(ctx, lessonId);
    const canRead =
      ScheduleAccess.canMark(ctx, owned(row)) ||
      ctx.canAccess(PERMISSIONS.ATTENDANCE_READ, ScheduleAccess.scope(owned(row)));
    if (!canRead) throw AppException.forbidden('Нет прав на просмотр посещаемости');
    const expected = (await this.roster.expected(this.prisma, [row])).get(row.id) ?? [];
    const marks = await this.prisma.attendanceMark.findMany({
      where: { lessonId },
      include: { markedBy: person, updatedBy: person, _count: { select: { changes: true } } },
    });
    // Дети с отметкой, которых уже нет в расчётном списке (изменились дни), остаются видны.
    const entries: RosterEntry[] = [...expected];
    for (const m of marks)
      if (!entries.some((e) => e.childId === m.childId))
        entries.push({
          childId: m.childId,
          source: 'SERVICE',
          serviceIds: [],
          trialBookingId: null,
          childTime: null,
        });
    const childIds = entries.map((e) => e.childId);
    const date = dateOnly(row.date);
    const [children, services, medical, bookings, settings] = await Promise.all([
      this.prisma.child.findMany({ where: { id: { in: childIds } }, select: CHILD_SELECT }),
      this.prisma.childService.findMany({
        where: { id: { in: entries.flatMap((e) => e.serviceIds) } },
        select: { id: true, category: true, tariff: { select: { name: true } } },
      }),
      this.roster.medical(this.prisma, childIds, date),
      this.prisma.trialBooking.findMany({
        where: { lessonId, status: { not: 'CANCELLED' } },
        include: { feedback: { select: { id: true } } },
      }),
      this.settings(row.organizationId),
    ]);
    const childById = new Map(children.map((c) => [c.id, c]));
    const now = new Date();
    const rows: RosterRow[] = entries
      .map((e) => {
        const c = childById.get(e.childId);
        const mark = marks.find((m) => m.childId === e.childId);
        const booking = bookings.find((b) => b.childId === e.childId);
        const med = medical.get(e.childId);
        return {
          child: {
            id: e.childId,
            fullName: c ? fullName(c) : '—',
            code: c?.code ?? '',
          },
          source: e.source,
          childTime: e.childTime
            ? {
                ...e.childTime,
                durationMinutes: e.childTime.endMinute - e.childTime.startMinute,
              }
            : null,
          services: services
            .filter((s) => e.serviceIds.includes(s.id))
            .map((s) => ({ id: s.id, tariffName: s.tariff.name, category: s.category })),
          medical: { status: med?.status ?? 'NONE', validUntil: med?.validUntil ?? null },
          mark: mark
            ? {
                id: mark.id,
                status: mark.status,
                comment: mark.comment,
                version: mark.version,
                markedBy: (mark.updatedBy ?? mark.markedBy)?.fullName ?? null,
                markedAt: mark.markedAt.toISOString(),
                updatedAt: mark.updatedAt.toISOString(),
                changes: mark._count.changes,
              }
            : null,
          trial: booking
            ? {
                bookingId: booking.id,
                status: booking.status,
                feedback: feedbackIndicator(
                  booking.feedback !== null,
                  row.endsAt,
                  settings.trialFeedbackAdminHours,
                  now,
                ),
              }
            : null,
        };
      })
      .sort((a, b) => a.child.fullName.localeCompare(b.child.fullName, 'ru'));
    const reason = this.markable(row, now);
    const scope = ScheduleAccess.scope(owned(row));
    return {
      lesson: toLessonView(row, expected.length, now),
      rows,
      markable: reason === null,
      markableReason: reason,
      canMark: reason === null && ScheduleAccess.canMark(ctx, owned(row)),
      canCorrect: ctx.canAccess(PERMISSIONS.ATTENDANCE_CORRECT, scope),
      requiresReason: dateOnly(row.date) < todayIn(row.branch.timeZone, now),
    };
  }

  // ---------------------------------------------------------------------------
  // Отметка
  // ---------------------------------------------------------------------------
  async mark(
    ctx: AccessContext,
    user: RequestUser,
    lessonId: string,
    dto: AttendanceMarkDto,
    client: ClientInfo,
  ): Promise<LessonRoster> {
    const row = await this.lessons.loadReadable(ctx, lessonId);
    if (!ScheduleAccess.canMark(ctx, owned(row)))
      throw AppException.forbidden('Нет прав на отметку посещаемости этого занятия');
    const reason = this.markable(row);
    if (reason) throw AppException.conflict(reason);
    const roster = (await this.roster.expected(this.prisma, [row])).get(row.id) ?? [];
    const existing = await this.prisma.attendanceMark.findUnique({
      where: { lessonId_childId: { lessonId, childId: dto.childId } },
    });
    if (!existing && !roster.some((e) => e.childId === dto.childId))
      throw AppException.badRequest('Ребёнка нет в списке этого занятия');
    const past = dateOnly(row.date) < todayIn(row.branch.timeZone);
    const comment = dto.comment?.trim() || null;
    if (existing) {
      if (existing.status === dto.status && existing.comment === comment)
        return this.rosterOf(ctx, lessonId);
      // ТЗ 2.1.24: каждая правка — с причиной; правка прошедшего дня — по праву исправления.
      if (!dto.reason?.trim()) throw AppException.badRequest('Укажите причину изменения отметки');
      if (past && !ctx.canAccess(PERMISSIONS.ATTENDANCE_CORRECT, ScheduleAccess.scope(owned(row))))
        throw AppException.forbidden('Исправление отметок прошедших дней — по отдельному праву');
      if (dto.expectedVersion && dto.expectedVersion !== existing.version)
        throw AppException.conflict('Отметку уже изменил другой пользователь — обновите список');
    }
    // Медицинский допуск — только предупреждение (ТЗ 2.1.28, пометка заказчика): отметка не блокируется.
    const med = (await this.roster.medical(this.prisma, [dto.childId], dateOnly(row.date))).get(
      dto.childId,
    );
    const medicalWarning = med ? med.status !== 'CLEARED' && med.status !== 'EXPIRING' : false;
    await this.prisma.$transaction(async (tx) => {
      let markId: string;
      if (existing) {
        const updated = await tx.attendanceMark.updateMany({
          where: { id: existing.id, version: existing.version },
          data: {
            status: dto.status,
            comment,
            medicalWarning,
            version: { increment: 1 },
            updatedById: user.id,
          },
        });
        if (updated.count === 0)
          throw AppException.conflict('Отметку уже изменил другой пользователь — обновите список');
        markId = existing.id;
      } else {
        const created = await tx.attendanceMark.createManyAndReturn({
          data: [
            {
              organizationId: row.organizationId,
              branchId: row.branchId,
              lessonId,
              childId: dto.childId,
              status: dto.status,
              comment,
              medicalWarning,
              markedById: user.id,
            },
          ],
          skipDuplicates: true,
          select: { id: true },
        });
        if (created.length === 0)
          throw AppException.conflict('Отметку уже поставил другой пользователь — обновите список');
        markId = created[0]!.id;
      }
      await tx.attendanceMarkChange.create({
        data: {
          markId,
          lessonId,
          childId: dto.childId,
          fromStatus: existing?.status ?? null,
          toStatus: dto.status,
          fromComment: existing?.comment ?? null,
          toComment: comment,
          reason: dto.reason?.trim() || null,
          actorId: user.id,
        },
      });
      // Пробное: факт посещения переводит запись в «Посетил» / «Не пришёл».
      await tx.trialBooking.updateMany({
        where: {
          lessonId,
          childId: dto.childId,
          status: { in: ['BOOKED', 'ATTENDED', 'NO_SHOW'] },
        },
        data: { status: dto.status === 'PRESENT' ? 'ATTENDED' : 'NO_SHOW' },
      });
      await recordOutbox(tx, {
        organizationId: row.organizationId,
        branchId: row.branchId,
        kind: existing ? 'ATTENDANCE_CORRECTED' : 'ATTENDANCE_MARKED',
        lessonId,
        childId: dto.childId,
        payload: {
          from: existing?.status ?? null,
          to: dto.status,
          date: dateOnly(row.date),
          coachId: row.coachId,
          kind: row.kind,
        },
        dedupeKey: `attendance:${markId}:${existing ? existing.version + 1 : 1}`,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: existing ? 'attendance.corrected' : 'attendance.marked',
          entityType: 'Lesson',
          entityId: lessonId,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: {
            childId: dto.childId,
            from: existing?.status ?? null,
            to: dto.status,
            reason: dto.reason ?? null,
          },
          client,
        },
        tx,
      );
      // Все дети отмечены — задача «посещаемость не отмечена» закрывается сама.
      const marked = await tx.attendanceMark.count({ where: { lessonId } });
      if (marked >= roster.length)
        await this.systemTasks.close(
          `attendance:${lessonId}`,
          'Посещаемость заполнена',
          user.id,
          tx,
        );
    });
    return this.rosterOf(ctx, lessonId);
  }

  // ---------------------------------------------------------------------------
  // История отметок (ТЗ 2.1.24)
  // ---------------------------------------------------------------------------
  async history(ctx: AccessContext, q: AttendanceHistoryQueryDto): Promise<AttendanceChangeView[]> {
    if (q.lessonId) {
      const row = await this.lessons.loadReadable(ctx, q.lessonId);
      if (
        !ScheduleAccess.canMark(ctx, owned(row)) &&
        !ctx.canAccess(PERMISSIONS.ATTENDANCE_READ, ScheduleAccess.scope(owned(row)))
      )
        throw AppException.forbidden();
    }
    const scope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.ATTENDANCE_READ);
    const ownScope = ScheduleAccess.branchWhere(ctx, PERMISSIONS.ATTENDANCE_MARK_OWN);
    if (!scope && !ownScope && !q.lessonId) throw AppException.forbidden();
    const lessonWhere: Prisma.LessonWhereInput = q.lessonId
      ? { id: q.lessonId }
      : {
          OR: [
            ...(scope ? [{ branch: scope }] : []),
            ...(ownScope ? [{ branch: ownScope, coach: { userId: ctx.userId } }] : []),
          ],
          ...(q.branchId ? { branchId: q.branchId } : {}),
          ...(q.from || q.to
            ? {
                date: {
                  ...(q.from ? { gte: parseDateOnly(q.from) } : {}),
                  ...(q.to ? { lte: parseDateOnly(q.to) } : {}),
                },
              }
            : {}),
        };
    const rows = await this.prisma.attendanceMarkChange.findMany({
      where: {
        ...(q.childId ? { childId: q.childId } : {}),
        mark: { lesson: lessonWhere },
      },
      include: {
        actor: person,
        mark: {
          include: {
            child: { select: CHILD_SELECT },
            lesson: { include: { group: { select: { name: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((r) => ({
      id: r.id,
      child: { id: r.childId, fullName: fullName(r.mark.child) },
      lesson: {
        id: r.lessonId,
        date: dateOnly(r.mark.lesson.date),
        startTime: clock(r.mark.lesson.startMinute),
        title: lessonTitle(r.mark.lesson),
      },
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      fromComment: r.fromComment,
      toComment: r.toComment,
      reason: r.reason,
      actor: r.actor,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // ---------------------------------------------------------------------------
  // Табель (ТЗ 2.1.24): по ребёнку, группе, тренеру, филиалу и периоду; выгрузка в Excel
  // ---------------------------------------------------------------------------
  private async timesheetRows(ctx: AccessContext, q: TimesheetQueryDto): Promise<TimesheetRow[]> {
    return (await this.timesheetRowsDetailed(ctx, q)).map(
      ({ held: _held, groupId: _groupId, ...row }) => row,
    );
  }

  /**
   * Строки табеля + признак «занятие проведено» (ПО1: прошло, не отменено, есть ожидаемые дети и
   * отмечены все — `displayStatus` = HELD). Один источник для табеля и отчёта по ваучерам (В1-б).
   */
  async timesheetRowsDetailed(
    ctx: AccessContext,
    q: TimesheetQueryDto,
  ): Promise<(TimesheetRow & { held: boolean; groupId: string | null })[]> {
    if (q.from > q.to) throw AppException.badRequest('Начало периода позже окончания');
    if (daysBetween(q.from, q.to) > MAX_RANGE_DAYS)
      throw AppException.badRequest(`Период табеля — не более ${MAX_RANGE_DAYS} дней`);
    const scope = ScheduleAccess.ownedWhere(
      ctx,
      PERMISSIONS.ATTENDANCE_READ,
      PERMISSIONS.ATTENDANCE_MARK_OWN,
    );
    if (!scope) throw AppException.forbidden();
    const lessons = await this.prisma.lesson.findMany({
      where: {
        AND: [
          scope,
          { date: { gte: parseDateOnly(q.from), lte: parseDateOnly(q.to) } },
          { status: { not: 'RESCHEDULED' } },
          q.branchId ? { branchId: q.branchId } : {},
          q.groupId ? { groupId: q.groupId } : {},
          q.coachId ? { coachId: q.coachId } : {},
        ],
      },
      include: LESSON_LIST_INCLUDE, // число отметок здесь не нужно — отметки читаются ниже по выбранным занятиям
      orderBy: [{ startsAt: 'asc' }],
      take: 5000,
    });
    const expected = await this.roster.expected(this.prisma, lessons);
    const marks = await this.prisma.attendanceMark.findMany({
      where: { lessonId: { in: lessons.map((l) => l.id) } },
      select: { lessonId: true, childId: true, status: true, comment: true },
    });
    const childIds = new Set<string>();
    for (const list of expected.values()) for (const e of list) childIds.add(e.childId);
    for (const m of marks) childIds.add(m.childId);
    const children = await this.prisma.child.findMany({
      where: { id: { in: [...childIds] } },
      select: CHILD_SELECT,
    });
    const names = new Map(children.map((c) => [c.id, fullName(c)]));
    const now = new Date();
    const rows: (TimesheetRow & { held: boolean; groupId: string | null })[] = [];
    for (const l of lessons) {
      const markedCount = marks.filter((m) => m.lessonId === l.id).length;
      const held =
        displayStatus(l.status as LessonStatus, l.endsAt, now, {
          marked: markedCount,
          expected: (expected.get(l.id) ?? []).length,
        }) === 'HELD';
      const ids = new Set((expected.get(l.id) ?? []).map((e) => e.childId));
      for (const m of marks) if (m.lessonId === l.id) ids.add(m.childId);
      for (const childId of ids) {
        if (q.childId && childId !== q.childId) continue;
        const mark = marks.find((m) => m.lessonId === l.id && m.childId === childId);
        // Отменённое и праздничное занятие учитывается отдельно — не пропуск ребёнка.
        let status: TimesheetCellStatus;
        if (l.status === 'CANCELLED') status = 'CANCELLED';
        else if (l.status === 'HOLIDAY') status = 'HOLIDAY';
        else if (mark) status = mark.status;
        else if (l.startsAt > now) continue;
        else status = 'NOT_MARKED';
        rows.push({
          lessonId: l.id,
          date: dateOnly(l.date),
          startTime: clock(l.startMinute),
          branch: l.branch.name,
          group: l.group?.name ?? null,
          coach: l.coach.fullName,
          kind: l.kind as LessonKind,
          child: { id: childId, fullName: names.get(childId) ?? '—' },
          status,
          comment: mark?.comment ?? null,
          held,
          groupId: l.groupId,
        });
      }
    }
    return rows;
  }

  async timesheet(ctx: AccessContext, q: TimesheetQueryDto): Promise<TimesheetResponse> {
    const rows = await this.timesheetRows(ctx, q);
    const summary = Object.fromEntries(
      (
        [
          'PRESENT',
          'ABSENT',
          'SICK',
          'VACATION',
          'NOT_ADMITTED',
          'NOT_MARKED',
          'CANCELLED',
          'HOLIDAY',
        ] as const
      ).map((s) => [s, rows.filter((r) => r.status === s).length]),
    ) as Record<TimesheetCellStatus, number>;
    const total = rows.length;
    const start = (q.page - 1) * q.pageSize;
    return {
      items: rows.slice(start, start + q.pageSize),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      summary,
    };
  }

  async exportTimesheet(
    ctx: AccessContext,
    user: RequestUser,
    q: TimesheetQueryDto,
    client: ClientInfo,
  ): Promise<Buffer> {
    const rows = await this.timesheetRows(ctx, q);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'IZUMRUD';
    const ws = wb.addWorksheet('Табель');
    ws.columns = [
      { header: 'Дата', key: 'date', width: 12 },
      { header: 'Время', key: 'time', width: 8 },
      { header: 'Филиал', key: 'branch', width: 24 },
      { header: 'Группа / занятие', key: 'group', width: 28 },
      { header: 'Тренер', key: 'coach', width: 26 },
      { header: 'Ребёнок', key: 'child', width: 32 },
      { header: 'Отметка', key: 'status', width: 20 },
      { header: 'Комментарий', key: 'comment', width: 30 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows)
      ws.addRow({
        date: r.date,
        time: r.startTime,
        branch: r.branch,
        group: r.group ?? LESSON_KIND_LABELS[r.kind],
        coach: r.coach,
        child: r.child.fullName,
        status: TIMESHEET_STATUS_LABELS[r.status],
        comment: r.comment ?? '',
      });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    await this.audit.record({
      actorUserId: user.id,
      action: 'attendance.exported',
      entityType: 'Attendance',
      data: { from: q.from, to: q.to, branchId: q.branchId ?? null, rows: rows.length },
      client,
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ---------------------------------------------------------------------------
  // Контроль незаполненной посещаемости (ТЗ 2.1.21): BullMQ, идемпотентно
  // ---------------------------------------------------------------------------
  async runControl(now = new Date()) {
    let tasks = 0;
    let notices = 0;
    let closed = 0;
    const since = new Date(now.getTime() - CONTROL_LOOKBACK_DAYS * DAY_MS);
    const found = await this.prisma.lesson.findMany({
      where: { status: 'SCHEDULED', endsAt: { gte: since, lte: now } },
      include: {
        ...LESSON_LIST_INCLUDE,
        branch: {
          select: {
            id: true,
            name: true,
            timeZone: true,
            organizationId: true,
            administratorId: true,
          },
        },
      },
    });
    const lessons = await withMarkCounts(this.prisma, found);
    const expected = await this.roster.expected(this.prisma, lessons);
    const settingsCache = new Map<string, Awaited<ReturnType<AttendanceService['settings']>>>();
    for (const l of lessons) {
      const roster = expected.get(l.id) ?? [];
      if (roster.length === 0) continue;
      const key = `attendance:${l.id}`;
      const marked = l._count.marks;
      if (marked >= roster.length) {
        if (await this.systemTasks.close(key, 'Посещаемость заполнена', null)) closed++;
        continue;
      }
      let settings = settingsCache.get(l.organizationId);
      if (!settings) {
        settings = await this.settings(l.organizationId);
        settingsCache.set(l.organizationId, settings);
      }
      const date = dateOnly(l.date);
      const dueAt = attendanceDueAt(date, settings.attendanceDueTime, l.branch.timeZone);
      if (now < dueAt) continue;
      const escalateAt = attendanceDueAt(
        addDays(date, 1),
        settings.attendanceDueTime,
        l.branch.timeZone,
      );
      const title = `${lessonTitle(l)} · ${date} ${clock(l.startMinute)}`;
      const task = await this.systemTasks.ensure({
        sourceKey: key,
        organizationId: l.organizationId,
        branchId: l.branchId,
        kind: 'ATTENDANCE_MISSING',
        title: `Отметить посещаемость: ${title}`,
        basis: `Посещаемость не отмечена к концу дня занятия: отмечено ${marked} из ${roster.length} (ТЗ 2.1.21)`,
        assigneeId: l.coach.userId,
        dueAt: escalateAt,
        lessonId: l.id,
      });
      if (task.created) tasks++;
      if (l.coach.userId)
        notices += await this.notifications.notifyUsers([l.coach.userId], {
          organizationId: l.organizationId,
          kind: 'attendance.missing',
          title: 'Не отмечена посещаемость',
          body: title,
          entityType: 'Lesson',
          entityId: l.id,
          link: `/attendance?lesson=${l.id}`,
          dedupeKey: `attendance:${l.id}:coach`,
        });
      if (now >= escalateAt) {
        // На следующий день — администратору, старшему тренеру и руководству.
        const recipients = [
          l.branch.administratorId,
          settings.seniorCoachUserId,
          settings.supervisorUserId,
        ].filter(Boolean) as string[];
        notices += await this.notifications.notifyUsers(recipients, {
          organizationId: l.organizationId,
          kind: 'attendance.escalation',
          title: 'Посещаемость не заполнена со вчерашнего дня',
          body: `${title} · тренер ${l.coach.fullName}`,
          entityType: 'Lesson',
          entityId: l.id,
          link: `/attendance?lesson=${l.id}`,
          dedupeKey: `attendance:${l.id}:escalation`,
        });
      }
    }
    if (tasks || notices || closed)
      this.logger.log(`Посещаемость: задач ${tasks}, уведомлений ${notices}, закрыто ${closed}`);
    return { checked: lessons.length, tasks, notices, closed };
  }

  /** Средняя посещаемость групп за 30 дней: присутствовал / все отметки (праздники и отмены не входят). */
  async groupRates(
    groupIds: readonly string[],
    now = new Date(),
  ): Promise<Map<string, number | null>> {
    const map = new Map<string, number | null>();
    if (groupIds.length === 0) return map;
    const since = new Date(now.getTime() - 30 * DAY_MS);
    const rows = await this.prisma.attendanceMark.groupBy({
      by: ['lessonId', 'status'],
      where: {
        lesson: {
          groupId: { in: [...groupIds] },
          status: 'SCHEDULED',
          startsAt: { gte: since, lte: now },
        },
      },
      _count: { _all: true },
    });
    const lessonGroups = await this.prisma.lesson.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.lessonId))] } },
      select: { id: true, groupId: true },
    });
    const groupOf = new Map(lessonGroups.map((l) => [l.id, l.groupId]));
    const acc = new Map<string, { present: number; total: number }>();
    for (const r of rows) {
      const g = groupOf.get(r.lessonId);
      if (!g) continue;
      const a = acc.get(g) ?? { present: 0, total: 0 };
      a.total += r._count._all;
      if (r.status === 'PRESENT') a.present += r._count._all;
      acc.set(g, a);
    }
    for (const id of groupIds) {
      const a = acc.get(id);
      map.set(id, a && a.total ? Math.round((a.present / a.total) * 1000) / 10 : null);
    }
    return map;
  }

  static label(status: AttendanceStatus) {
    return ATTENDANCE_STATUS_LABELS[status];
  }
}
