import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type Paginated,
  type TimeEntryDetailView,
  type MyTimesheetView,
  type TimeEntryView,
  type TimesheetReportView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { scopeWhere, todayIso } from '../checklists/checklist-scope.js';
import { dateOnly, isoDate } from '../franchise/franchise-scope.js';
import { employeeName } from '../academy/assignments.service.js';
import type {
  CheckInDto,
  CorrectionDto,
  EntryListQueryDto,
  ManualEntryDto,
  MyEntriesQueryDto,
  ReportQueryDto,
} from './timesheet.dto.js';
import { durationMinutes, eachDate, plannedOn, type WeeklyDay } from './timesheet-domain.js';

const P = PERMISSIONS;
const FUTURE_TOLERANCE_MS = 5 * 60_000;
const MAX_REPORT_DAYS = 62;

const include = {
  employee: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  _count: { select: { corrections: true } },
} satisfies Prisma.TimeEntryInclude;
type Row = Prisma.TimeEntryGetPayload<{ include: typeof include }>;

function view(r: Row): TimeEntryView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    branchId: r.branchId,
    employee: { id: r.employee.id, fullName: employeeName(r.employee) },
    workDate: isoDate(r.workDate) ?? '',
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt?.toISOString() ?? null,
    durationMinutes: durationMinutes(r.startedAt, r.endedAt),
    status: r.status,
    source: r.source,
    createdReason: r.createdReason,
    correctionsCount: r._count.corrections,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Нарушения БД (пересечение интервалов, вторая открытая запись, триггеры) → понятные ответы 409/400. */
function mapDbError(error: unknown): never {
  const cause = (
    error as {
      meta?: {
        driverAdapterError?: { cause?: { originalCode?: string; originalMessage?: string } };
      };
    } | null
  )?.meta?.driverAdapterError?.cause;
  const message = cause?.originalMessage ?? (error as Error | null)?.message ?? '';
  const code = cause?.originalCode;
  if (/time_entries_one_open_uq/.test(message))
    throw AppException.conflict('У сотрудника уже есть открытая запись: сначала зафиксируйте уход');
  if (code === '23P01' || /time_entries_no_overlap|exclusion/i.test(message))
    throw AppException.conflict(
      'Интервал пересекается с другой записью рабочего времени сотрудника',
    );
  if (/time_entries_interval_chk|time_corrections_interval_chk/.test(message))
    throw AppException.validation([
      { field: 'endedAt', messages: ['Окончание должно быть позже начала'] },
    ]);
  throw error;
}

function timeZoneDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);
}

/**
 * Тайм-трекер (ТЗ 2.5.6; ADR-073): отметки прихода/ухода самим сотрудником и ручной ввод/исправление уполномоченным.
 * Время изменяется только через append-only журнал исправлений (триггер БД применяет исправление к записи и
 * не допускает иных правок). Нет геолокации, штрафов, формул опозданий и влияния на зарплату; план/факт — справочно.
 */
@Injectable()
export class TimesheetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ самообслуживание

  private async myEmployee(user: RequestUser) {
    const e = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: {
        id: true,
        organizationId: true,
        status: true,
        lastName: true,
        firstName: true,
        middleName: true,
      },
    });
    if (!e) throw AppException.forbidden('Учётная запись не связана с сотрудником');
    return e;
  }

  async checkIn(user: RequestUser, dto: CheckInDto, client: ClientInfo) {
    const emp = await this.myEmployee(user);
    if (emp.status === 'DISMISSED') throw AppException.forbidden('Сотрудник уволен');
    const today = dateOnly(todayIso())!;
    const current = await this.prisma.employeeAssignment.findMany({
      where: {
        employeeId: emp.id,
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gte: today } }],
      },
      select: { branchId: true },
    });
    const branches = [...new Set(current.map((c) => c.branchId))];
    let branchId = dto.branchId;
    if (branchId) {
      if (!branches.includes(branchId))
        throw AppException.badRequest('У сотрудника нет действующего назначения в этом филиале');
    } else if (branches.length === 1) branchId = branches[0];
    else
      throw AppException.badRequest(
        branches.length === 0
          ? 'У сотрудника нет действующего назначения в филиале'
          : 'Укажите филиал отметки',
      );
    const branch = await this.prisma.branch.findUniqueOrThrow({
      where: { id: branchId! },
      select: { id: true, timeZone: true },
    });
    const startedAt = new Date();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const r = await tx.timeEntry.create({
          data: {
            organizationId: emp.organizationId,
            branchId: branch.id,
            employeeId: emp.id,
            workDate: dateOnly(timeZoneDate(startedAt, branch.timeZone))!,
            startedAt,
            source: 'SELF',
            createdById: user.id,
          },
          include,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'timesheet.checked_in',
            entityType: 'TimeEntry',
            entityId: r.id,
            organizationId: r.organizationId,
            branchId: r.branchId,
            client,
          },
          tx,
        );
        return r;
      });
      return view(row);
    } catch (e) {
      mapDbError(e);
    }
  }

  async checkOut(user: RequestUser, client: ClientInfo) {
    const emp = await this.myEmployee(user);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM time_entries WHERE employee_id = ${emp.id}::uuid AND ended_at IS NULL FOR UPDATE`;
        const open = rows[0];
        if (!open) throw AppException.conflict('Нет открытой записи: приход не отмечен');
        const entry = await tx.timeEntry.findUniqueOrThrow({ where: { id: open.id } });
        const now = new Date();
        const endedAt =
          now.getTime() > entry.startedAt.getTime() ? now : new Date(entry.startedAt.getTime() + 1);
        const r = await tx.timeEntry.update({
          where: { id: open.id },
          data: { endedAt, status: 'CLOSED' },
          include,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'timesheet.checked_out',
            entityType: 'TimeEntry',
            entityId: r.id,
            organizationId: r.organizationId,
            branchId: r.branchId,
            client,
          },
          tx,
        );
        return r;
      });
      return view(row);
    } catch (e) {
      if (e instanceof AppException) throw e;
      mapDbError(e);
    }
  }

  async myEntries(user: RequestUser, q: MyEntriesQueryDto): Promise<MyTimesheetView> {
    const emp = await this.myEmployee(user);
    const today = dateOnly(todayIso())!;
    const assignments = await this.prisma.employeeAssignment.findMany({
      where: {
        employeeId: emp.id,
        validFrom: { lte: today },
        OR: [{ validTo: null }, { validTo: { gte: today } }],
      },
      select: { branch: { select: { id: true, name: true } } },
    });
    const byId = new Map(assignments.map((a) => [a.branch.id, a.branch.name]));
    const branches = [...byId].map(([id, name]) => ({ id, name }));
    branches.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const rows = await this.prisma.timeEntry.findMany({
      where: {
        employeeId: emp.id,
        ...(q.from || q.to
          ? {
              workDate: {
                ...(q.from ? { gte: dateOnly(q.from)! } : {}),
                ...(q.to ? { lte: dateOnly(q.to)! } : {}),
              },
            }
          : {}),
      },
      orderBy: { startedAt: 'desc' },
      take: 200,
      include,
    });
    return {
      open: rows.find((r) => r.status === 'OPEN')
        ? view(rows.find((r) => r.status === 'OPEN')!)
        : null,
      items: rows.map(view),
      branches,
    };
  }

  async myReport(user: RequestUser, q: ReportQueryDto) {
    const emp = await this.myEmployee(user);
    return this.buildReport(emp.id, q.from, q.to);
  }

  // ------------------------------------------------------------------ руководитель

  private async loadEntryInScope(
    ctx: AccessContext,
    id: string,
    permission: typeof P.TIMESHEET_READ | typeof P.TIMESHEET_MANAGE,
  ) {
    const r = await this.prisma.timeEntry.findUnique({ where: { id }, include });
    if (
      !r ||
      !ctx.canAccess(permission, { organizationId: r.organizationId, branchId: r.branchId })
    )
      throw AppException.notFound('Запись не найдена');
    return r;
  }

  async list(ctx: AccessContext, q: EntryListQueryDto): Promise<Paginated<TimeEntryView>> {
    const empty = {
      items: [],
      meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 0 },
    };
    const parts = scopeWhere(ctx, P.TIMESHEET_READ);
    if (!parts) return empty;
    const and: Prisma.TimeEntryWhereInput[] = [{ OR: parts }];
    if (q.employeeId) and.push({ employeeId: q.employeeId });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.organizationId) and.push({ organizationId: q.organizationId });
    if (q.status) and.push({ status: q.status });
    if (q.from) and.push({ workDate: { gte: dateOnly(q.from)! } });
    if (q.to) and.push({ workDate: { lte: dateOnly(q.to)! } });
    const where: Prisma.TimeEntryWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.timeEntry.count({ where }),
      this.prisma.timeEntry.findMany({
        where,
        include,
        orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(view),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async get(ctx: AccessContext, user: RequestUser, id: string): Promise<TimeEntryDetailView> {
    const r = await this.prisma.timeEntry.findUnique({ where: { id }, include });
    if (!r) throw AppException.notFound('Запись не найдена');
    const own = await this.prisma.employee.findFirst({
      where: { id: r.employeeId, userId: user.id },
      select: { id: true },
    });
    if (
      !own &&
      !ctx.canAccess(P.TIMESHEET_READ, { organizationId: r.organizationId, branchId: r.branchId })
    )
      throw AppException.notFound('Запись не найдена');
    const corrections = await this.prisma.timeEntryCorrection.findMany({
      where: { entryId: id },
      orderBy: { seq: 'asc' },
      include: { author: { select: { id: true, fullName: true } } },
    });
    return {
      ...view(r),
      corrections: corrections.map((c) => ({
        id: c.id,
        seq: c.seq,
        prevStartedAt: c.prevStartedAt.toISOString(),
        prevEndedAt: c.prevEndedAt?.toISOString() ?? null,
        newStartedAt: c.newStartedAt.toISOString(),
        newEndedAt: c.newEndedAt?.toISOString() ?? null,
        reason: c.reason,
        author: c.author,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  private assertTimes(startedAt: Date, endedAt: Date | null) {
    if (Number.isNaN(startedAt.getTime()) || (endedAt && Number.isNaN(endedAt.getTime())))
      throw AppException.validation([{ field: 'startedAt', messages: ['Некорректное время'] }]);
    const limit = Date.now() + FUTURE_TOLERANCE_MS;
    if (startedAt.getTime() > limit || (endedAt && endedAt.getTime() > limit))
      throw AppException.validation([
        { field: 'startedAt', messages: ['Время не может быть в будущем'] },
      ]);
    if (endedAt && endedAt.getTime() <= startedAt.getTime())
      throw AppException.validation([
        { field: 'endedAt', messages: ['Окончание должно быть позже начала'] },
      ]);
  }

  async createManual(
    ctx: AccessContext,
    user: RequestUser,
    dto: ManualEntryDto,
    client: ClientInfo,
  ) {
    const emp = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: { id: true, organizationId: true, status: true },
    });
    const branch = await this.prisma.branch.findUnique({
      where: { id: dto.branchId },
      select: { id: true, organizationId: true, timeZone: true },
    });
    // Нет права/чужой — одинаковый 404.
    if (
      !emp ||
      !branch ||
      branch.organizationId !== emp.organizationId ||
      !ctx.canAccess(P.TIMESHEET_MANAGE, {
        organizationId: emp.organizationId,
        branchId: branch.id,
      })
    )
      throw AppException.notFound('Сотрудник или филиал не найден');
    const startedAt = new Date(dto.startedAt);
    const endedAt = new Date(dto.endedAt);
    this.assertTimes(startedAt, endedAt);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const r = await tx.timeEntry.create({
          data: {
            organizationId: emp.organizationId,
            branchId: branch.id,
            employeeId: emp.id,
            workDate: dateOnly(timeZoneDate(startedAt, branch.timeZone))!,
            startedAt,
            endedAt,
            status: 'CLOSED',
            source: 'MANAGER',
            createdReason: dto.reason,
            createdById: user.id,
          },
          include,
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'timesheet.entry_created',
            entityType: 'TimeEntry',
            entityId: r.id,
            organizationId: r.organizationId,
            branchId: r.branchId,
            data: { employeeId: emp.id, reason: dto.reason },
            client,
          },
          tx,
        );
        return r;
      });
      return view(row);
    } catch (e) {
      mapDbError(e);
    }
  }

  async correct(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: CorrectionDto,
    client: ClientInfo,
  ) {
    const entry = await this.loadEntryInScope(ctx, id, P.TIMESHEET_MANAGE);
    if (!dto.startedAt && !dto.endedAt)
      throw AppException.validation([
        { field: 'startedAt', messages: ['Укажите новое начало и/или окончание'] },
      ]);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM time_entries WHERE id = ${id}::uuid FOR UPDATE`;
        const cur = await tx.timeEntry.findUniqueOrThrow({ where: { id } });
        const newStarted = dto.startedAt ? new Date(dto.startedAt) : cur.startedAt;
        const newEnded = dto.endedAt ? new Date(dto.endedAt) : cur.endedAt;
        this.assertTimes(newStarted, newEnded);
        if (
          newStarted.getTime() === cur.startedAt.getTime() &&
          newEnded?.getTime() === cur.endedAt?.getTime()
        )
          throw AppException.badRequest('Значения не изменились');
        const last = await tx.timeEntryCorrection.findFirst({
          where: { entryId: id },
          orderBy: { seq: 'desc' },
          select: { seq: true },
        });
        const c = await tx.timeEntryCorrection.create({
          data: {
            entryId: id,
            seq: (last?.seq ?? 0) + 1,
            prevStartedAt: cur.startedAt,
            prevEndedAt: cur.endedAt,
            newStartedAt: newStarted,
            newEndedAt: newEnded,
            reason: dto.reason,
            authorId: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'timesheet.entry_corrected',
            entityType: 'TimeEntry',
            entityId: id,
            organizationId: entry.organizationId,
            branchId: entry.branchId,
            data: { seq: c.seq, reason: dto.reason },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      if (e instanceof AppException) throw e;
      mapDbError(e);
    }
    return this.get(ctx, user, id);
  }

  // ------------------------------------------------------------------ план / факт

  async report(
    ctx: AccessContext,
    user: RequestUser,
    q: ReportQueryDto,
  ): Promise<TimesheetReportView> {
    if (!q.employeeId) return this.myReport(user, q);
    const emp = await this.prisma.employee.findUnique({
      where: { id: q.employeeId },
      select: { id: true, organizationId: true, userId: true },
    });
    if (!emp) throw AppException.notFound('Сотрудник не найден');
    if (emp.userId !== user.id) {
      const branches = await this.prisma.employeeAssignment.findMany({
        where: { employeeId: emp.id },
        select: { branchId: true },
      });
      const allowed =
        ctx.canAccess(P.TIMESHEET_READ, { organizationId: emp.organizationId }) ||
        branches.some((b) =>
          ctx.canAccess(P.TIMESHEET_READ, {
            organizationId: emp.organizationId,
            branchId: b.branchId,
          }),
        );
      if (!allowed) throw AppException.notFound('Сотрудник не найден');
    }
    return this.buildReport(emp.id, q.from, q.to, emp.userId === user.id ? undefined : ctx);
  }

  /** План (график этапа 6) и факт по дням — только факты; график не задан → план `null`. */
  private async buildReport(
    employeeId: string,
    from: string,
    to: string,
    ctx?: AccessContext,
  ): Promise<TimesheetReportView> {
    const days = eachDate(from, to);
    if (days.length === 0 || days.length > MAX_REPORT_DAYS)
      throw AppException.validation([
        { field: 'to', messages: [`Период — от 1 до ${MAX_REPORT_DAYS} дней`] },
      ]);
    const emp = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: { id: true, lastName: true, firstName: true, middleName: true },
    });
    const [schedules, entries] = await Promise.all([
      this.prisma.employeeWorkSchedule.findMany({
        where: {
          employeeId,
          validFrom: { lte: dateOnly(to)! },
          OR: [{ validTo: null }, { validTo: { gte: dateOnly(from)! } }],
        },
      }),
      this.prisma.timeEntry.findMany({
        where: { employeeId, workDate: { gte: dateOnly(from)!, lte: dateOnly(to)! } },
        orderBy: { startedAt: 'asc' },
      }),
    ]);
    // Руководитель с филиальной областью видит только записи своих филиалов.
    const visible = ctx
      ? entries.filter((e) =>
          ctx.canAccess(P.TIMESHEET_READ, {
            organizationId: e.organizationId,
            branchId: e.branchId,
          }),
        )
      : entries;
    const rows = schedules.map((s) => ({
      validFrom: isoDate(s.validFrom) ?? '',
      validTo: isoDate(s.validTo),
      weeklyPattern: s.weeklyPattern as unknown as WeeklyDay[],
    }));
    let planned: number | null = null;
    let actual = 0;
    const out = days.map((date) => {
      const p = plannedOn(rows, date);
      if (p) planned = (planned ?? 0) + p.minutes;
      const dayEntries = visible.filter((e) => isoDate(e.workDate) === date);
      const minutes = dayEntries.reduce(
        (t, e) => t + (durationMinutes(e.startedAt, e.endedAt) ?? 0),
        0,
      );
      actual += minutes;
      return {
        date,
        plannedMinutes: p?.minutes ?? null,
        plannedIntervals: p?.intervals ?? [],
        actualMinutes: minutes,
        openEntry: dayEntries.some((e) => e.endedAt === null),
        entries: dayEntries.map((e) => e.id),
      };
    });
    return {
      employee: { id: emp.id, fullName: employeeName(emp) },
      from,
      to,
      hasSchedule: rows.length > 0,
      plannedMinutes: planned,
      actualMinutes: actual,
      days: out,
    };
  }
}
