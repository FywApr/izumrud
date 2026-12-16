import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type EmployeeAchievementView,
  type EmployeeCommentView,
  type EmployeeWorkScheduleView,
  type WeeklyPatternDay,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { AssignmentsService } from './assignments.service.js';
import { EmployeeAccess } from './employee-access.js';
import type {
  CreateAchievementDto,
  CreateEmployeeCommentDto,
  CreateWorkScheduleDto,
} from './employees.dto.js';

const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** Проверка недельного шаблона: уникальные дни, from < to, интервалы одного дня не пересекаются. */
export function validateWeeklyPattern(pattern: readonly WeeklyPatternDay[]): string | null {
  const days = new Set<number>();
  for (const day of pattern) {
    if (days.has(day.dayOfWeek)) return `День недели ${day.dayOfWeek} указан дважды`;
    days.add(day.dayOfWeek);
    const sorted = [...day.intervals].sort((a, b) => toMinutes(a.from) - toMinutes(b.from));
    let previousEnd = -1;
    for (const interval of sorted) {
      const from = toMinutes(interval.from);
      const to = toMinutes(interval.to);
      if (from >= to) return `День ${day.dayOfWeek}: начало интервала должно быть раньше окончания`;
      if (from < previousEnd) return `День ${day.dayOfWeek}: интервалы пересекаются`;
      previousEnd = to;
    }
  }
  return null;
}

/**
 * Плановый график работы, комментарии и регалии сотрудника (ТЗ 2.3.2–2.3.3).
 * График хранится версиями (новая версия закрывает прежнюю), комментарии — append-only,
 * регалии не удаляются, а архивируются. Фактический учёт рабочего времени — Q-HR-03.
 */
@Injectable()
export class EmployeeProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: EmployeeAccess,
    private readonly assignments: AssignmentsService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------- work schedules

  async listSchedules(ctx: AccessContext, employeeId: string): Promise<EmployeeWorkScheduleView[]> {
    await this.access.assert(ctx, employeeId);
    const rows = await this.prisma.employeeWorkSchedule.findMany({
      where: { employeeId },
      orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      validFrom: dateOnly(row.validFrom),
      validTo: row.validTo ? dateOnly(row.validTo) : null,
      weeklyPattern: row.weeklyPattern as unknown as WeeklyPatternDay[],
      plannedHoursPerMonth: row.plannedHoursPerMonth?.toFixed(2) ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createSchedule(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreateWorkScheduleDto,
    client: ClientInfo,
  ): Promise<EmployeeWorkScheduleView[]> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    if (info.status === 'DISMISSED') throw AppException.conflict('Сотрудник уволен');
    if (!isRealDate(dto.validFrom)) {
      throw AppException.validation([{ field: 'validFrom', messages: ['Некорректная дата'] }]);
    }
    const patternError = validateWeeklyPattern(dto.weeklyPattern);
    if (patternError)
      throw AppException.validation([{ field: 'weeklyPattern', messages: [patternError] }]);
    if (dto.plannedHoursPerMonth !== undefined && Number(dto.plannedHoursPerMonth) > 744) {
      throw AppException.validation([
        { field: 'plannedHoursPerMonth', messages: ['Не более 744 часов в месяц'] },
      ]);
    }
    const validFrom = parseDateOnly(dto.validFrom);

    await this.prisma.$transaction(async (tx) => {
      await this.assignments.lockEmployee(tx, employeeId);
      const open = await tx.employeeWorkSchedule.findFirst({
        where: { employeeId, validTo: null },
        select: { id: true, validFrom: true },
      });
      const lastClosed = await tx.employeeWorkSchedule.findFirst({
        where: { employeeId, validTo: { not: null } },
        orderBy: { validTo: 'desc' },
        select: { validTo: true },
      });
      const floor = open?.validFrom ?? lastClosed?.validTo ?? null;
      if (floor && validFrom < floor) {
        throw AppException.validation([
          {
            field: 'validFrom',
            messages: [`Дата не может быть раньше ${dateOnly(floor)} (история графиков)`],
          },
        ]);
      }
      if (open) {
        await tx.employeeWorkSchedule.update({
          where: { id: open.id },
          data: { validTo: validFrom },
        });
      }
      const created = await tx.employeeWorkSchedule.create({
        data: {
          organizationId: info.organizationId,
          employeeId,
          validFrom,
          weeklyPattern: dto.weeklyPattern.map((day) => ({
            dayOfWeek: day.dayOfWeek,
            intervals: day.intervals.map((i) => ({ from: i.from, to: i.to })),
          })) as unknown as Prisma.InputJsonValue,
          plannedHoursPerMonth: dto.plannedHoursPerMonth ?? null,
          createdById: user.id,
        },
        select: { id: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.work_schedule_created',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: {
            scheduleId: created.id,
            validFrom: dto.validFrom,
            closedScheduleId: open?.id ?? null,
            plannedHoursPerMonth: dto.plannedHoursPerMonth ?? null,
          },
          client,
        },
        tx,
      );
    });
    return this.listSchedules(ctx, employeeId);
  }

  // -------------------------------------------------------------------- comments

  async listComments(ctx: AccessContext, employeeId: string): Promise<EmployeeCommentView[]> {
    // Комментарии руководителя — служебные: чтение только с employees.manage.
    await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    const rows = await this.prisma.employeeComment.findMany({
      where: { employeeId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        text: true,
        createdAt: true,
        author: { select: { id: true, fullName: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      text: row.text,
      author: row.author ? { id: row.author.id, name: row.author.fullName } : null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async addComment(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreateEmployeeCommentDto,
    client: ClientInfo,
  ): Promise<EmployeeCommentView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employeeComment.create({
        data: {
          organizationId: info.organizationId,
          employeeId,
          text: dto.text,
          authorId: user.id,
        },
        select: { id: true, text: true, createdAt: true },
      });
      // Текст комментария в аудит не пишется.
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.comment_added',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: { commentId: created.id },
          client,
        },
        tx,
      );
      return created;
    });
    return {
      id: row.id,
      text: row.text,
      author: { id: user.id, name: user.fullName },
      createdAt: row.createdAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------- achievements

  async listAchievements(
    ctx: AccessContext,
    employeeId: string,
    includeArchived = false,
  ): Promise<EmployeeAchievementView[]> {
    await this.access.assert(ctx, employeeId);
    const rows = await this.prisma.employeeAchievement.findMany({
      where: { employeeId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ year: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      year: row.year,
      description: row.description,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async addAchievement(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    dto: CreateAchievementDto,
    client: ClientInfo,
  ): Promise<EmployeeAchievementView> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employeeAchievement.create({
        data: {
          organizationId: info.organizationId,
          employeeId,
          kind: dto.kind,
          title: dto.title,
          year: dto.year ?? null,
          description: dto.description?.trim() || null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.achievement_added',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: {
            achievementId: created.id,
            kind: dto.kind,
            title: dto.title,
            year: dto.year ?? null,
          },
          client,
        },
        tx,
      );
      return created;
    });
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      year: row.year,
      description: row.description,
      archivedAt: null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async archiveAchievement(
    ctx: AccessContext,
    user: RequestUser,
    employeeId: string,
    achievementId: string,
    client: ClientInfo,
  ): Promise<void> {
    const info = await this.access.assert(ctx, employeeId, PERMISSIONS.EMPLOYEES_MANAGE);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeAchievement.updateMany({
        where: { id: achievementId, employeeId, archivedAt: null },
        data: { archivedAt: new Date() },
      });
      if (updated.count !== 1) throw AppException.notFound('Запись не найдена или уже в архиве');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'employee.achievement_archived',
          entityType: 'Employee',
          entityId: employeeId,
          organizationId: info.organizationId,
          branchId: info.branchIds[0] ?? null,
          data: { achievementId },
          client,
        },
        tx,
      );
    });
  }
}
