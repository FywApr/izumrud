import { myCoachIds, myGroupWhere } from '../tasks/accounting-scope.js';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type GroupChildRow,
  type GroupDetail,
  type GroupHistoryItem,
  type GroupListItem,
  type GroupListResponse,
  type GroupTariffOverrideView,
  type GroupTariffRow,
  type SlotImpact,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { dateOnly, fullName, todayIso } from '../children-parents/shared/normalize.js';
import {
  groupIncompatibility,
  groupTariffAvailability,
  requiresGroup,
  tariffAvailableInBranch,
} from '../enrollments-services/domain/enrollment-rules.js';
import { AttendanceService } from '../schedule/attendance.service.js';
import { RosterService } from '../schedule/roster.service.js';
import { ScheduleAccess } from '../schedule/schedule-access.js';
import { clock } from '../schedule/schedule-time.js';
import type { GroupRegistryQueryDto, TariffOverrideDto } from './dto/groups.dto.js';

const person = { select: { id: true, fullName: true } } as const;

const REGISTRY_INCLUDE = {
  branch: { select: { id: true, name: true, city: true } },
  direction: { select: { id: true, name: true } },
  coach: { select: { id: true, fullName: true, userId: true } },
  hall: { select: { id: true, name: true } },
  slots: {
    where: { archivedAt: null },
    orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
    select: { id: true, dayOfWeek: true, startMinute: true, endMinute: true },
  },
  _count: { select: { services: { where: { status: 'ACTIVE' } } } },
} satisfies Prisma.GroupInclude;

type RegistryRow = Prisma.GroupGetPayload<{ include: typeof REGISTRY_INCLUDE }>;

const OVERRIDE_INCLUDE = {
  tariff: { select: { name: true } },
  createdBy: person,
  revokedBy: person,
} satisfies Prisma.GroupTariffOverrideInclude;

type OverrideRow = Prisma.GroupTariffOverrideGetPayload<{ include: typeof OVERRIDE_INCLUDE }>;

function toOverrideView(o: OverrideRow): GroupTariffOverrideView {
  return {
    id: o.id,
    tariffId: o.tariffId,
    tariffName: o.tariff.name,
    mode: o.mode,
    reason: o.reason,
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
    revokedAt: o.revokedAt?.toISOString() ?? null,
    revokedBy: o.revokedBy,
    revokeReason: o.revokeReason,
  };
}

/**
 * Реестр и карточка группы (ТЗ 2.1.18, 2.1.19). Группа — физическая связка «тренер + зал +
 * расписание», не тариф. Дети — уникальные дети с действующими услугами (ребёнок с двумя
 * услугами в группе считается один раз), свободные места — от лимита группы (по умолчанию 23).
 */
@Injectable()
export class GroupsRegistryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attendance: AttendanceService,
    private readonly roster: RosterService,
  ) {}

  private scopeWhere(ctx: AccessContext): Prisma.GroupWhereInput {
    const scope = ScheduleAccess.ownedWhere(
      ctx,
      PERMISSIONS.GROUPS_READ,
      PERMISSIONS.SCHEDULE_READ_OWN,
    );
    if (!scope) throw AppException.forbidden();
    return scope as Prisma.GroupWhereInput;
  }

  private async uniqueChildren(groupIds: readonly string[]) {
    const rows = await this.prisma.childService.groupBy({
      by: ['groupId', 'childId'],
      where: { groupId: { in: [...groupIds] }, status: 'ACTIVE' },
    });
    const map = new Map<string, number>();
    for (const r of rows) if (r.groupId) map.set(r.groupId, (map.get(r.groupId) ?? 0) + 1);
    return map;
  }

  private toItem(row: RegistryRow, children: number, rate: number | null): GroupListItem {
    return {
      id: row.id,
      name: row.name,
      branch: { id: row.branch.id, name: row.branch.name },
      direction: row.direction,
      level: row.level,
      additionalLevels: row.additionalLevels.filter((l) => l !== row.level),
      coach: { id: row.coach.id, fullName: row.coach.fullName },
      hall: row.hall,
      slots: row.slots,
      children,
      capacity: row.capacity,
      freePlaces: Math.max(0, row.capacity - children),
      attendanceRate: rate,
      status: row.status,
      isCompetitive: row.isCompetitive,
    };
  }

  async list(ctx: AccessContext, q: GroupRegistryQueryDto): Promise<GroupListResponse> {
    const search = q.search?.trim();
    const rows = await this.prisma.group.findMany({
      where: {
        AND: [
          this.scopeWhere(ctx),
          q.status ? { status: q.status } : { status: 'ACTIVE' },
          q.branchId ? { branchId: q.branchId } : {},
          q.coachId ? { coachId: q.coachId } : {},
          // У1: только сужение по закреплениям отдела учёта; область прав — `scopeWhere` выше.
          q.mine ? myGroupWhere(await myCoachIds(this.prisma, ctx.userId)) : {},
          q.directionId ? { directionId: q.directionId } : {},
          q.level ? { OR: [{ level: q.level }, { additionalLevels: { has: q.level } }] } : {},
          search
            ? {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { coach: { fullName: { contains: search, mode: 'insensitive' } } },
                  { hall: { name: { contains: search, mode: 'insensitive' } } },
                ],
              }
            : {},
        ],
      },
      include: REGISTRY_INCLUDE,
      take: 2000,
    });
    // Число детей и посещаемость нужны по всем группам только для сортировки по ним; иначе считаем
    // лишь для группы на запрошенной странице (иначе агрегаты читают журнал всех групп сети).
    const ids = rows.map((r) => r.id);
    const sortByChildren = q.sort === 'children' || q.sort === 'free';
    const sortByAttendance = q.sort === 'attendance';
    const [children, rates] = await Promise.all([
      sortByChildren ? this.uniqueChildren(ids) : new Map<string, number>(),
      sortByAttendance ? this.attendance.groupRates(ids) : new Map<string, number | null>(),
    ]);
    const items = rows.map((r) => this.toItem(r, children.get(r.id) ?? 0, rates.get(r.id) ?? null));
    const dir = q.order === 'desc' ? -1 : 1;
    const nullsLast = (v: number | null) => (v === null ? Number.NEGATIVE_INFINITY * dir : v);
    const cmp: Record<string, (a: GroupListItem, b: GroupListItem) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'ru'),
      branch: (a, b) =>
        a.branch.name.localeCompare(b.branch.name, 'ru') || a.name.localeCompare(b.name, 'ru'),
      coach: (a, b) => a.coach.fullName.localeCompare(b.coach.fullName, 'ru'),
      children: (a, b) => a.children - b.children,
      free: (a, b) => a.freePlaces - b.freePlaces,
      attendance: (a, b) => nullsLast(a.attendanceRate) - nullsLast(b.attendanceRate),
    };
    items.sort((a, b) => dir * (cmp[q.sort ?? 'branch'] ?? cmp.branch!)(a, b));
    const total = items.length;
    const start = (q.page - 1) * q.pageSize;
    const pageRows = items.slice(start, start + q.pageSize);
    if (pageRows.length) {
      const pageIds = pageRows.map((i) => i.id);
      const [pageChildren, pageRates] = await Promise.all([
        sortByChildren ? children : this.uniqueChildren(pageIds),
        sortByAttendance ? rates : this.attendance.groupRates(pageIds),
      ]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (let i = 0; i < pageRows.length; i++) {
        const it = pageRows[i]!;
        pageRows[i] = this.toItem(
          byId.get(it.id)!,
          pageChildren.get(it.id) ?? 0,
          pageRates.get(it.id) ?? null,
        );
      }
    }
    return {
      items: pageRows,
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
      abilities: { create: ctx.has(PERMISSIONS.GROUPS_MANAGE) },
    };
  }

  private async load(ctx: AccessContext, id: string) {
    const row = await this.prisma.group.findUnique({ where: { id }, include: REGISTRY_INCLUDE });
    if (!row || !ScheduleAccess.canReadGroup(ctx, row))
      throw AppException.notFound('Группа не найдена');
    return row;
  }

  async detail(ctx: AccessContext, id: string): Promise<GroupDetail> {
    const row = await this.load(ctx, id);
    const [children, rates] = await Promise.all([
      this.uniqueChildren([id]),
      this.attendance.groupRates([id]),
    ]);
    const scope = { organizationId: row.organizationId, branchId: row.branchId };
    return {
      ...this.toItem(row, children.get(id) ?? 0, rates.get(id) ?? null),
      organizationId: row.organizationId,
      activeServices: row._count.services,
      abilities: {
        manage: ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, scope),
        manageTariffs: ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, scope),
        readSchedule: ScheduleAccess.canReadLesson(ctx, row),
        readAttendance:
          ctx.canAccess(PERMISSIONS.ATTENDANCE_READ, scope) || ScheduleAccess.canMark(ctx, row),
        bookTrial: ctx.canAccess(PERMISSIONS.TRIALS_MANAGE, scope),
      },
    };
  }

  /** Дети группы из реальных действующих услуг (без отдельной связи «ребёнок — группа»). */
  async children(ctx: AccessContext, id: string): Promise<GroupChildRow[]> {
    const row = await this.load(ctx, id);
    if (
      !ctx.canAccess(PERMISSIONS.CHILDREN_READ, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      }) &&
      !ScheduleAccess.canReadLesson(ctx, row)
    )
      throw AppException.forbidden();
    const services = await this.prisma.childService.findMany({
      where: { groupId: id, status: 'ACTIVE' },
      include: {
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
        tariff: { select: { name: true } },
        conditions: {
          where: { validTo: null },
          take: 1,
          include: { slots: { select: { dayOfWeek: true, startMinute: true, endMinute: true } } },
        },
      },
      orderBy: { startDate: 'asc' },
    });
    const medical = await this.roster.medical(
      this.prisma,
      [...new Set(services.map((s) => s.childId))],
      todayIso(),
    );
    const byChild = new Map<string, GroupChildRow>();
    for (const s of services) {
      const entry =
        byChild.get(s.childId) ??
        ({
          child: {
            id: s.child.id,
            fullName: fullName(s.child),
            code: s.child.code,
            birthDate: dateOnly(s.child.birthDate),
          },
          services: [],
          enrolledOn: dateOnly(s.startDate),
          medical: {
            status: medical.get(s.childId)?.status ?? 'NONE',
            validUntil: medical.get(s.childId)?.validUntil ?? null,
          },
        } satisfies GroupChildRow);
      entry.services.push({
        id: s.id,
        tariffName: s.tariff.name,
        category: s.category,
        startDate: dateOnly(s.startDate),
        plannedEndDate: s.plannedEndDate ? dateOnly(s.plannedEndDate) : null,
        days: (s.conditions[0]?.slots ?? [])
          .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute)
          .map((d) => ({
            dayOfWeek: d.dayOfWeek,
            startTime: clock(d.startMinute),
            endTime: clock(d.endMinute),
          })),
      });
      if (dateOnly(s.startDate) < entry.enrolledOn) entry.enrolledOn = dateOnly(s.startDate);
      byChild.set(s.childId, entry);
    }
    return [...byChild.values()].sort((a, b) =>
      a.child.fullName.localeCompare(b.child.fullName, 'ru'),
    );
  }

  // ---------------------------------------------------------------------------
  // Тарифы группы: автоматический подбор + ручные исключения (ТЗ 2.1.19)
  // ---------------------------------------------------------------------------
  async tariffs(
    ctx: AccessContext,
    id: string,
  ): Promise<{ rows: GroupTariffRow[]; history: GroupTariffOverrideView[] }> {
    const row = await this.load(ctx, id);
    const [tariffs, overrides] = await Promise.all([
      this.prisma.tariff.findMany({
        where: { status: 'ACTIVE' },
        include: { branches: { select: { branchId: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.groupTariffOverride.findMany({
        where: { groupId: id },
        include: OVERRIDE_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const active = overrides.filter((o) => o.revokedAt === null);
    const shape = {
      ...row,
      tariffOverrides: active.map((o) => ({ tariffId: o.tariffId, mode: o.mode })),
    };
    const rows: GroupTariffRow[] = tariffs
      .filter(
        (t) =>
          requiresGroup(t.category) &&
          tariffAvailableInBranch(
            {
              territory: t.territory,
              territoryCity: t.territoryCity,
              branchIds: t.branches.map((b) => b.branchId),
            },
            { id: row.branchId, city: row.branch.city },
          ),
      )
      .map((t) => {
        const override = active.find((o) => o.tariffId === t.id) ?? null;
        const reason = groupTariffAvailability(t, shape);
        return {
          tariff: {
            id: t.id,
            name: t.name,
            category: t.category,
            level: t.level,
            lessonsPerWeek: t.lessonsPerWeek,
            lessonDurationMinutes: t.lessonDurationMinutes,
          },
          autoReason: groupIncompatibility(t, row),
          override: override ? toOverrideView(override) : null,
          available: reason === null,
          reason,
        };
      })
      .sort(
        (a, b) =>
          Number(b.available) - Number(a.available) ||
          a.tariff.name.localeCompare(b.tariff.name, 'ru'),
      );
    return { rows, history: overrides.map(toOverrideView) };
  }

  private assertManage(ctx: AccessContext, row: { organizationId: string; branchId: string }) {
    if (
      !ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.forbidden();
  }

  async addOverride(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TariffOverrideDto,
    client: ClientInfo,
  ) {
    const row = await this.load(ctx, id);
    this.assertManage(ctx, row);
    const tariff = await this.prisma.tariff.findFirst({
      where: { id: dto.tariffId, status: 'ACTIVE' },
    });
    if (!tariff || !requiresGroup(tariff.category))
      throw AppException.badRequest('Тариф не найден или оформляется без группы');
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.groupTariffOverride.findFirst({
        where: { groupId: id, tariffId: dto.tariffId, revokedAt: null },
      });
      if (existing)
        throw AppException.conflict(
          'Для тарифа уже действует ручное исключение — сначала отмените его',
        );
      const created = await tx.groupTariffOverride.create({
        data: {
          groupId: id,
          tariffId: dto.tariffId,
          mode: dto.mode,
          reason: dto.reason,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'group.tariff_override_added',
          entityType: 'Group',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: {
            overrideId: created.id,
            tariffId: dto.tariffId,
            mode: dto.mode,
            reason: dto.reason,
          },
          client,
        },
        tx,
      );
    });
    return this.tariffs(ctx, id);
  }

  async revokeOverride(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    overrideId: string,
    reason: string,
    client: ClientInfo,
  ) {
    const row = await this.load(ctx, id);
    this.assertManage(ctx, row);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.groupTariffOverride.updateMany({
        where: { id: overrideId, groupId: id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: user.id, revokeReason: reason },
      });
      if (updated.count === 0) throw AppException.notFound('Действующее исключение не найдено');
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'group.tariff_override_revoked',
          entityType: 'Group',
          entityId: id,
          organizationId: row.organizationId,
          branchId: row.branchId,
          data: { overrideId, reason },
          client,
        },
        tx,
      );
    });
    return this.tariffs(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // История и последствия изменения расписания
  // ---------------------------------------------------------------------------
  async history(ctx: AccessContext, id: string): Promise<GroupHistoryItem[]> {
    const row = await this.load(ctx, id);
    if (
      !ctx.canAccess(PERMISSIONS.GROUPS_READ, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.forbidden();
    const logs = await this.prisma.auditLog.findMany({
      where: { entityType: 'Group', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { actor: person },
    });
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      actor: l.actor,
      createdAt: l.createdAt.toISOString(),
      diff: l.diff,
    }));
  }

  async slotImpact(ctx: AccessContext, id: string, slotId: string): Promise<SlotImpact> {
    const row = await this.load(ctx, id);
    const slot = await this.prisma.scheduleSlot.findFirst({
      where: { id: slotId, groupId: id, archivedAt: null },
      select: { id: true, dayOfWeek: true, startMinute: true, endMinute: true },
    });
    if (!slot) throw AppException.notFound('Занятие расписания не найдено');
    const [used, futureLessons] = await Promise.all([
      this.prisma.childServiceConditionSlot.findMany({
        where: { slotId, condition: { validTo: null, service: { status: 'ACTIVE' } } },
        include: {
          condition: {
            include: {
              slots: { orderBy: { dayOfWeek: 'asc' } },
              service: {
                include: {
                  child: {
                    select: { id: true, lastName: true, firstName: true, middleName: true },
                  },
                  tariff: { select: { name: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.lesson.count({
        where: { slotId, status: 'SCHEDULED', startsAt: { gt: new Date() } },
      }),
    ]);
    void row;
    return {
      slot,
      services: used.map((u) => ({
        serviceId: u.condition.service.id,
        child: { id: u.condition.service.child.id, fullName: fullName(u.condition.service.child) },
        tariffName: u.condition.service.tariff.name,
        serviceStatus: u.condition.service.status,
        startDate: dateOnly(u.condition.service.startDate),
        days: u.condition.slots.map((c) => ({
          slotId: c.slotId,
          dayOfWeek: c.dayOfWeek,
          startMinute: c.startMinute,
          endMinute: c.endMinute,
          childStartMinute: c.childStartMinute,
          childEndMinute: c.childEndMinute,
        })),
      })),
      total: used.length,
      futureLessons,
      blocked: used.length > 0,
    };
  }

  /** Учётные записи, которые можно связать с тренером: активные сотрудники с доступом к филиалу. */
  async coachUserCandidates(ctx: AccessContext, branchId: string) {
    const branch = await this.prisma.branch.findUnique({ where: { id: branchId } });
    if (
      !branch ||
      !ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, { organizationId: branch.organizationId, branchId })
    )
      throw AppException.forbidden();
    const now = new Date();
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        coachProfile: null,
        assignments: {
          some: {
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            AND: [
              {
                OR: [
                  { scopeType: 'NETWORK' },
                  { scopeType: 'ORGANIZATION', organizationId: branch.organizationId },
                  { scopeType: 'BRANCH', branchId },
                ],
              },
            ],
          },
        },
      },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true },
    });
  }
}
