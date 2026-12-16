import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type GroupView, type PermissionCode } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../children-parents/shared/access.policy.js';
import { dateOnly, parseDateOnly } from '../children-parents/shared/normalize.js';
import { recordGroupCoachChange, recordGroupCoachCreated } from './group-coach-history.js';
import { LessonGeneratorService } from '../schedule/lesson-generator.service.js';
import { OccupancyService, conflictError } from '../schedule/occupancy.service.js';
import {
  addDays,
  checkAvailability,
  todayIn,
  type Availability,
} from '../schedule/schedule-time.js';
import type {
  CreateCoachDto,
  CreateGroupDto,
  CreateHallDto,
  GroupsQueryDto,
  SlotInputDto,
  UpdateCoachDto,
  UpdateDirectionDto,
  UpdateGroupDto,
  UpdateHallDto,
} from './dto/groups.dto.js';

type Tx = Prisma.TransactionClient;

const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** Нарушение EXCLUDE-ограничения пересечения расписания → понятная ошибка 409. */
export function scheduleConflict(error: unknown): AppException | null {
  const text = String((error as { message?: string })?.message ?? error);
  if (text.includes('schedule_slots_hall_overlap_excl'))
    return AppException.conflict('Зал уже занят в это время другой группой');
  if (text.includes('schedule_slots_coach_overlap_excl'))
    return AppException.conflict('Тренер уже ведёт занятие в это время');
  return null;
}

const GROUP_INCLUDE = {
  branch: { select: { id: true, name: true } },
  direction: { select: { id: true, name: true } },
  coach: { select: { id: true, fullName: true } },
  hall: { select: { id: true, name: true } },
  slots: {
    where: { archivedAt: null },
    orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
    select: { id: true, dayOfWeek: true, startMinute: true, endMinute: true },
  },
  _count: { select: { services: { where: { status: 'ACTIVE' } } } },
  tariffOverrides: { where: { revokedAt: null }, select: { tariffId: true, mode: true } },
} satisfies Prisma.GroupInclude;

type GroupRow = Prisma.GroupGetPayload<{ include: typeof GROUP_INCLUDE }>;

export function toGroupView(row: GroupRow): GroupView {
  return {
    id: row.id,
    organizationId: row.organizationId,
    branch: row.branch,
    name: row.name,
    direction: row.direction,
    level: row.level,
    additionalLevels: (row.additionalLevels ?? []).filter((l) => l !== row.level),
    coach: row.coach,
    hall: row.hall,
    capacity: row.capacity,
    isCompetitive: row.isCompetitive,
    status: row.status,
    slots: row.slots,
    activeServices: row._count.services,
  };
}

/**
 * Минимальные справочники «Группы и залы», необходимые для зачисления (ТЗ 2.1.18–2.1.20):
 * направления, тренеры, залы, группы и регулярное расписание. Полный модуль (карточка группы,
 * исключения расписания, посещаемость) — отдельный этап.
 */
@Injectable()
export class GroupsCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly occupancy: OccupancyService,
    private readonly generator: LessonGeneratorService,
  ) {}

  /**
   * Новая версия шаблона (ТЗ 2.1.20, 2.1.22): время внутри графика доступности зала (если график
   * задан) и без пересечений с уже назначенными разовыми и сформированными занятиями.
   */
  private async assertTemplateFree(
    branchId: string,
    hallId: string,
    coachId: string,
    slots: { dayOfWeek: number; startMinute: number; endMinute: number }[],
    excludeGroupId?: string,
  ) {
    const [hall, branch] = await Promise.all([
      this.prisma.hall.findUniqueOrThrow({ where: { id: hallId } }),
      this.prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { timeZone: true } }),
    ]);
    for (const slot of slots) {
      const av = checkAvailability(
        hall.availability as Availability,
        slot.dayOfWeek,
        slot.startMinute,
        slot.endMinute,
      );
      if (av.status === 'OUTSIDE') throw AppException.conflict(`Зал «${hall.name}»: ${av.reason}`);
    }
    const from = todayIn(branch.timeZone);
    const conflicts = (
      await Promise.all(
        slots.map((slot) =>
          this.occupancy.templateConflicts(
            this.prisma,
            { hallId, coachId, ...slot, from },
            excludeGroupId,
          ),
        ),
      )
    ).flat();
    if (conflicts.length) throw conflictError(conflicts);
  }

  private branchWhere(
    ctx: AccessContext,
    permission: PermissionCode,
  ): Prisma.BranchWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return {};
    return {
      OR: [{ organizationId: { in: scope.organizationIds } }, { id: { in: scope.branchIds } }],
    };
  }

  // ---------------------------------------------------------------------------
  // Направления (уровень сети)
  // ---------------------------------------------------------------------------
  async listDirections(ctx: AccessContext, includeArchived = false) {
    if (!ctx.has(PERMISSIONS.GROUPS_READ) && !ctx.has(PERMISSIONS.TARIFFS_READ))
      throw AppException.forbidden();
    return this.prisma.direction.findMany({
      where: includeArchived ? {} : { status: 'ACTIVE' },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, status: true },
    });
  }

  private assertNetworkManage(ctx: AccessContext) {
    if (!ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, {}))
      throw AppException.forbidden('Справочник направлений ведётся на уровне сети');
  }

  async createDirection(ctx: AccessContext, user: RequestUser, name: string, client: ClientInfo) {
    this.assertNetworkManage(ctx);
    const exists = await this.prisma.direction.findUnique({ where: { name } });
    if (exists) throw AppException.conflict('Такое направление уже есть');
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.direction.create({ data: { name } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'direction.created',
          entityType: 'Direction',
          entityId: row.id,
          data: { name },
          client,
        },
        tx,
      );
      return { id: row.id, name: row.name, status: row.status };
    });
  }

  async updateDirection(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateDirectionDto,
    client: ClientInfo,
  ) {
    this.assertNetworkManage(ctx);
    const current = await this.prisma.direction.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Направление не найдено');
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.direction.update({ where: { id }, data: dto });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'direction.updated',
          entityType: 'Direction',
          entityId: id,
          data: { ...dto },
          client,
        },
        tx,
      );
      return { id: row.id, name: row.name, status: row.status };
    });
  }

  // ---------------------------------------------------------------------------
  // Тренеры
  // ---------------------------------------------------------------------------
  private coachInclude = {
    branches: { select: { branch: { select: { id: true, name: true } } } },
    category: { select: { id: true, name: true } },
    user: { select: { id: true, fullName: true } },
  } satisfies Prisma.CoachInclude;

  /** Категория тренера — из справочника сети, только действующая (ТЗ 2.2.3). */
  private async assertCategory(categoryId: string | null | undefined) {
    if (!categoryId) return;
    const cat = await this.prisma.coachCategory.findFirst({
      where: { id: categoryId, status: 'ACTIVE' },
    });
    if (!cat) throw AppException.badRequest('Категория тренера не найдена или в архиве');
  }

  /** Учётная запись тренера: активный пользователь, не связанный с другим тренером. */
  private async assertCoachUser(userId: string | null | undefined, coachId?: string) {
    if (!userId) return;
    const user = await this.prisma.user.findFirst({ where: { id: userId, status: 'ACTIVE' } });
    if (!user) throw AppException.badRequest('Учётная запись не найдена или заблокирована');
    const linked = await this.prisma.coach.findFirst({
      where: { userId, ...(coachId ? { id: { not: coachId } } : {}) },
    });
    if (linked) throw AppException.conflict('Учётная запись уже связана с другим тренером');
  }

  private toCoachView(
    row: Prisma.CoachGetPayload<{ include: GroupsCatalogService['coachInclude'] }>,
  ) {
    return {
      id: row.id,
      organizationId: row.organizationId,
      fullName: row.fullName,
      phone: row.phone,
      category: row.category,
      user: row.user,
      status: row.status,
      branches: row.branches.map((b) => b.branch),
    };
  }

  async listCoaches(ctx: AccessContext, branchId?: string, includeArchived = false) {
    const branchScope = this.branchWhere(ctx, PERMISSIONS.GROUPS_READ);
    if (!branchScope) throw AppException.forbidden();
    const rows = await this.prisma.coach.findMany({
      where: {
        ...(includeArchived ? {} : { status: 'ACTIVE' }),
        branches: { some: { ...(branchId ? { branchId } : {}), branch: branchScope } },
      },
      orderBy: { fullName: 'asc' },
      include: this.coachInclude,
    });
    return rows.map((r) => this.toCoachView(r));
  }

  /** Филиалы тренера: одна организация и право groups.manage в каждом. */
  private async resolveCoachBranches(ctx: AccessContext, branchIds: string[]) {
    if (branchIds.length === 0) throw AppException.badRequest('Укажите хотя бы один филиал');
    const branches = [];
    for (const id of branchIds)
      branches.push(await this.policy.resolveBranch(ctx, id, PERMISSIONS.GROUPS_MANAGE));
    const orgs = new Set(branches.map((b) => b.organizationId));
    if (orgs.size !== 1)
      throw AppException.badRequest('Филиалы тренера должны относиться к одной организации');
    return branches;
  }

  async createCoach(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateCoachDto,
    client: ClientInfo,
  ) {
    const branches = await this.resolveCoachBranches(ctx, dto.branchIds);
    const organizationId = branches[0]!.organizationId;
    await this.assertCategory(dto.categoryId);
    await this.assertCoachUser(dto.userId);
    return this.prisma.$transaction(async (tx: Tx) => {
      const created = await tx.coach.create({
        data: {
          organizationId,
          fullName: dto.fullName,
          phone: dto.phone ?? null,
          categoryId: dto.categoryId ?? null,
          userId: dto.userId ?? null,
        },
      });
      await tx.coachBranch.createMany({
        data: branches.map((b) => ({ coachId: created.id, branchId: b.id, organizationId })),
      });
      const coach = await tx.coach.findUniqueOrThrow({
        where: { id: created.id },
        include: this.coachInclude,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'coach.created',
          entityType: 'Coach',
          entityId: coach.id,
          organizationId,
          branchId: branches[0]!.id,
          data: {
            fullName: dto.fullName,
            branchIds: dto.branchIds,
            categoryId: dto.categoryId ?? null,
          },
          client,
        },
        tx,
      );
      return this.toCoachView(coach);
    });
  }

  async updateCoach(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateCoachDto,
    client: ClientInfo,
  ) {
    const coach = await this.prisma.coach.findUnique({ where: { id }, include: this.coachInclude });
    if (!coach) throw AppException.notFound('Тренер не найден');
    const currentBranchIds = coach.branches.map((b) => b.branch.id);
    const canManage = currentBranchIds.some((branchId) =>
      ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, { organizationId: coach.organizationId, branchId }),
    );
    if (!canManage) throw AppException.notFound('Тренер не найден');
    if (dto.branchIds) {
      const branches = await this.resolveCoachBranches(ctx, dto.branchIds);
      if (branches[0]!.organizationId !== coach.organizationId)
        throw AppException.badRequest('Нельзя перенести тренера в другую организацию');
      const removed = currentBranchIds.filter((b) => !dto.branchIds!.includes(b));
      for (const branchId of removed) {
        if (
          !ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, {
            organizationId: coach.organizationId,
            branchId,
          })
        )
          throw AppException.forbidden('Нет прав на открепление тренера от филиала');
        const activeGroups = await this.prisma.group.count({
          where: { coachId: id, branchId, status: 'ACTIVE' },
        });
        if (activeGroups > 0)
          throw AppException.conflict('У тренера есть действующие группы в открепляемом филиале');
      }
    }
    await this.assertCategory(dto.categoryId);
    await this.assertCoachUser(dto.userId, id);
    if (dto.status === 'ARCHIVED') {
      const activeGroups = await this.prisma.group.count({
        where: { coachId: id, status: 'ACTIVE' },
      });
      if (activeGroups > 0) throw AppException.conflict('У тренера есть действующие группы');
    }
    return this.prisma.$transaction(async (tx: Tx) => {
      if (dto.branchIds) {
        await tx.coachBranch.deleteMany({
          where: { coachId: id, branchId: { notIn: dto.branchIds } },
        });
        await tx.coachBranch.createMany({
          data: dto.branchIds.map((branchId) => ({
            coachId: id,
            branchId,
            organizationId: coach.organizationId,
          })),
          skipDuplicates: true,
        });
      }
      const row = await tx.coach.update({
        where: { id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
          // Смена категории не меняет цену оформленных услуг: у них снимок цены и категории.
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.userId !== undefined ? { userId: dto.userId } : {}),
          ...(dto.status ? { status: dto.status } : {}),
        },
        include: this.coachInclude,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'coach.updated',
          entityType: 'Coach',
          entityId: id,
          organizationId: coach.organizationId,
          data: {
            ...dto,
            ...(dto.categoryId !== undefined
              ? { category: { from: coach.categoryId, to: dto.categoryId } }
              : {}),
          },
          client,
        },
        tx,
      );
      return this.toCoachView(row);
    });
  }

  // ---------------------------------------------------------------------------
  // Залы
  // ---------------------------------------------------------------------------
  async listHalls(ctx: AccessContext, branchId?: string, includeArchived = false) {
    const branchScope = this.branchWhere(ctx, PERMISSIONS.GROUPS_READ);
    if (!branchScope) throw AppException.forbidden();
    const rows = await this.prisma.hall.findMany({
      where: {
        ...(includeArchived ? {} : { status: 'ACTIVE' }),
        ...(branchId ? { branchId } : {}),
        branch: branchScope,
      },
      orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }],
      include: { branch: { select: { name: true } } },
    });
    return rows.map((h) => ({
      id: h.id,
      branchId: h.branchId,
      branchName: h.branch.name,
      name: h.name,
      status: h.status,
    }));
  }

  async createHall(ctx: AccessContext, user: RequestUser, dto: CreateHallDto, client: ClientInfo) {
    const branch = await this.policy.resolveBranch(ctx, dto.branchId, PERMISSIONS.GROUPS_MANAGE);
    const exists = await this.prisma.hall.findUnique({
      where: { branchId_name: { branchId: branch.id, name: dto.name } },
    });
    if (exists) throw AppException.conflict('Зал с таким названием в филиале уже есть');
    return this.prisma.$transaction(async (tx: Tx) => {
      const hall = await tx.hall.create({
        data: { branchId: branch.id, organizationId: branch.organizationId, name: dto.name },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'hall.created',
          entityType: 'Hall',
          entityId: hall.id,
          organizationId: branch.organizationId,
          branchId: branch.id,
          data: { name: dto.name },
          client,
        },
        tx,
      );
      return {
        id: hall.id,
        branchId: branch.id,
        branchName: branch.name,
        name: hall.name,
        status: hall.status,
      };
    });
  }

  async updateHall(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateHallDto,
    client: ClientInfo,
  ) {
    const hall = await this.prisma.hall.findUnique({
      where: { id },
      include: { branch: { select: { name: true } } },
    });
    if (
      !hall ||
      !ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, {
        organizationId: hall.organizationId,
        branchId: hall.branchId,
      })
    )
      throw AppException.notFound('Зал не найден');
    if (dto.status === 'ARCHIVED') {
      const used = await this.prisma.group.count({ where: { hallId: id, status: 'ACTIVE' } });
      if (used > 0) throw AppException.conflict('В зале занимаются действующие группы');
    }
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.hall.update({ where: { id }, data: dto });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'hall.updated',
          entityType: 'Hall',
          entityId: id,
          organizationId: hall.organizationId,
          branchId: hall.branchId,
          data: { ...dto },
          client,
        },
        tx,
      );
      return {
        id: row.id,
        branchId: row.branchId,
        branchName: hall.branch.name,
        name: row.name,
        status: row.status,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Группы и расписание
  // ---------------------------------------------------------------------------
  async listGroups(ctx: AccessContext, query: GroupsQueryDto): Promise<GroupView[]> {
    const branchScope = this.branchWhere(ctx, PERMISSIONS.GROUPS_READ);
    if (!branchScope) throw AppException.forbidden();
    const rows = await this.prisma.group.findMany({
      where: {
        ...(query.includeArchived ? {} : { status: 'ACTIVE' }),
        ...(query.branchId ? { branchId: query.branchId } : {}),
        ...(query.coachId ? { coachId: query.coachId } : {}),
        branch: branchScope,
      },
      orderBy: [{ branch: { name: 'asc' } }, { name: 'asc' }],
      include: GROUP_INCLUDE,
    });
    return rows.map(toGroupView);
  }

  async getGroup(ctx: AccessContext, id: string): Promise<GroupView> {
    const row = await this.prisma.group.findUnique({ where: { id }, include: GROUP_INCLUDE });
    if (
      !row ||
      !ctx.canAccess(PERMISSIONS.GROUPS_READ, {
        organizationId: row.organizationId,
        branchId: row.branchId,
      })
    )
      throw AppException.notFound('Группа не найдена');
    return toGroupView(row);
  }

  /** Тренер и зал должны быть действующими и относиться к филиалу группы. */
  private async assertCoachAndHall(
    branch: { id: string; organizationId: string },
    coachId: string,
    hallId: string,
  ) {
    const coach = await this.prisma.coach.findFirst({
      where: {
        id: coachId,
        organizationId: branch.organizationId,
        status: 'ACTIVE',
        branches: { some: { branchId: branch.id } },
      },
    });
    if (!coach)
      throw AppException.badRequest('Тренер не работает в выбранном филиале или в архиве');
    const hall = await this.prisma.hall.findFirst({
      where: { id: hallId, branchId: branch.id, status: 'ACTIVE' },
    });
    if (!hall) throw AppException.badRequest('Зал не относится к филиалу или в архиве');
  }

  private slotData(slot: SlotInputDto) {
    const startMinute = toMinutes(slot.startTime);
    const endMinute = toMinutes(slot.endTime);
    if (endMinute <= startMinute)
      throw AppException.badRequest('Время окончания должно быть позже начала');
    return { dayOfWeek: slot.dayOfWeek, startMinute, endMinute };
  }

  async createGroup(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateGroupDto,
    client: ClientInfo,
  ) {
    const branch = await this.policy.resolveBranch(ctx, dto.branchId, PERMISSIONS.GROUPS_MANAGE);
    const direction = await this.prisma.direction.findFirst({
      where: { id: dto.directionId, status: 'ACTIVE' },
    });
    if (!direction) throw AppException.badRequest('Направление не найдено или в архиве');
    await this.assertCoachAndHall(branch, dto.coachId, dto.hallId);
    if (dto.slots.length === 0)
      throw AppException.badRequest('Добавьте хотя бы одно занятие в расписание');
    const slots = dto.slots.map((s) => this.slotData(s));
    await this.assertTemplateFree(branch.id, dto.hallId, dto.coachId, slots);
    try {
      return await this.prisma.$transaction(async (tx: Tx) => {
        const group = await tx.group.create({
          data: {
            organizationId: branch.organizationId,
            branchId: branch.id,
            name: dto.name,
            directionId: dto.directionId,
            level: dto.level,
            additionalLevels: (dto.additionalLevels ?? []).filter((l) => l !== dto.level),
            coachId: dto.coachId,
            hallId: dto.hallId,
            capacity: dto.capacity ?? undefined,
            isCompetitive: dto.isCompetitive ?? false,
          },
        });
        const created = await tx.scheduleSlot.createManyAndReturn({
          data: slots.map((s) => ({
            ...s,
            groupId: group.id,
            branchId: branch.id,
            hallId: dto.hallId,
            coachId: dto.coachId,
          })),
          select: { id: true },
        });
        // История тренеров группы для атрибуции оплат (ТЗ 2.3.10, M6) — в той же транзакции.
        await recordGroupCoachCreated(tx, {
          organizationId: branch.organizationId,
          groupId: group.id,
          coachId: dto.coachId,
          userId: user.id,
        });
        // Конкретные занятия по шаблону — сразу, в той же транзакции (ТЗ 2.1.20).
        await this.generator.generateForSlots(
          tx,
          created.map((c) => c.id),
        );
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'group.created',
            entityType: 'Group',
            entityId: group.id,
            organizationId: branch.organizationId,
            branchId: branch.id,
            data: {
              name: dto.name,
              coachId: dto.coachId,
              hallId: dto.hallId,
              level: dto.level,
              additionalLevels: dto.additionalLevels ?? [],
              slots,
            },
            client,
          },
          tx,
        );
        return toGroupView(
          await tx.group.findUniqueOrThrow({ where: { id: group.id }, include: GROUP_INCLUDE }),
        );
      });
    } catch (error) {
      throw scheduleConflict(error) ?? error;
    }
  }

  private async loadManagedGroup(ctx: AccessContext, id: string) {
    const group = await this.prisma.group.findUnique({ where: { id } });
    if (
      !group ||
      !ctx.canAccess(PERMISSIONS.GROUPS_READ, {
        organizationId: group.organizationId,
        branchId: group.branchId,
      })
    )
      throw AppException.notFound('Группа не найдена');
    if (
      !ctx.canAccess(PERMISSIONS.GROUPS_MANAGE, {
        organizationId: group.organizationId,
        branchId: group.branchId,
      })
    )
      throw AppException.forbidden();
    return group;
  }

  async updateGroup(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateGroupDto,
    client: ClientInfo,
  ) {
    const group = await this.loadManagedGroup(ctx, id);
    const coachId = dto.coachId ?? group.coachId;
    const hallId = dto.hallId ?? group.hallId;
    if (dto.coachId || dto.hallId)
      await this.assertCoachAndHall(
        { id: group.branchId, organizationId: group.organizationId },
        coachId,
        hallId,
      );
    if (dto.status === 'ARCHIVED') {
      const active = await this.prisma.childService.count({
        where: { groupId: id, status: 'ACTIVE' },
      });
      if (active > 0)
        throw AppException.conflict('В группе есть действующие услуги: сначала переведите детей');
    }
    if (
      (dto.coachId && dto.coachId !== group.coachId) ||
      (dto.hallId && dto.hallId !== group.hallId)
    ) {
      const slots = await this.prisma.scheduleSlot.findMany({
        where: { groupId: id, archivedAt: null },
        select: { dayOfWeek: true, startMinute: true, endMinute: true },
      });
      await this.assertTemplateFree(group.branchId, hallId, coachId, slots, id);
    }
    try {
      return await this.prisma.$transaction(async (tx: Tx) => {
        // Смешанная группа (ТЗ 2.1.19): согласованные дополнительные уровни без второй группы.
        // Оформленные услуги не пересматриваются — у них снимок условий.
        const level = dto.level ?? group.level;
        await tx.group.update({
          where: { id },
          data: {
            ...dto,
            ...(dto.additionalLevels !== undefined || dto.level !== undefined
              ? {
                  additionalLevels: (dto.additionalLevels ?? group.additionalLevels).filter(
                    (l) => l !== level,
                  ),
                }
              : {}),
          },
        });
        if (dto.coachId || dto.hallId) {
          // Регулярные слоты следуют за тренером и залом группы (проверка пересечений — EXCLUDE).
          await tx.scheduleSlot.updateMany({
            where: { groupId: id, archivedAt: null },
            data: { coachId, hallId },
          });
          // Будущие занятия шаблона следуют за тренером и залом; прошлые не меняются.
          const moved = await this.generator.retargetFuture(tx, id, { coachId, hallId });
          if (dto.coachId && dto.coachId !== group.coachId) {
            // История тренеров группы для атрибуции оплат (ТЗ 2.3.10, M6) — в той же транзакции.
            await recordGroupCoachChange(tx, {
              organizationId: group.organizationId,
              groupId: id,
              coachId: dto.coachId,
              userId: user.id,
            });
            await tx.scheduleOutboxEvent.createMany({
              data: [
                {
                  organizationId: group.organizationId,
                  branchId: group.branchId,
                  kind: 'COACH_CHANGED',
                  payload: {
                    groupId: id,
                    from: group.coachId,
                    to: dto.coachId,
                    futureLessons: moved,
                    recalculation: false,
                  },
                  dedupeKey: `group:${id}:coach:${dto.coachId}:${Date.now()}`,
                },
              ],
              skipDuplicates: true,
            });
          }
        }
        if (dto.status === 'ARCHIVED') {
          const slotIds = (
            await tx.scheduleSlot.findMany({ where: { groupId: id }, select: { id: true } })
          ).map((s) => s.id);
          await this.generator.dropUntouchedFuture(tx, slotIds, dateOnly(new Date()));
        }
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'group.updated',
            entityType: 'Group',
            entityId: id,
            organizationId: group.organizationId,
            branchId: group.branchId,
            data: { ...dto },
            client,
          },
          tx,
        );
        return toGroupView(
          await tx.group.findUniqueOrThrow({ where: { id }, include: GROUP_INCLUDE }),
        );
      });
    } catch (error) {
      throw scheduleConflict(error) ?? error;
    }
  }

  async addSlot(
    ctx: AccessContext,
    user: RequestUser,
    groupId: string,
    dto: SlotInputDto,
    client: ClientInfo,
  ) {
    const group = await this.loadManagedGroup(ctx, groupId);
    if (group.status !== 'ACTIVE') throw AppException.badRequest('Группа в архиве');
    const slot = this.slotData(dto);
    await this.assertTemplateFree(group.branchId, group.hallId, group.coachId, [slot]);
    try {
      return await this.prisma.$transaction(async (tx: Tx) => {
        const row = await tx.scheduleSlot.create({
          data: {
            ...slot,
            groupId,
            branchId: group.branchId,
            hallId: group.hallId,
            coachId: group.coachId,
          },
        });
        await this.generator.generateForSlots(tx, [row.id]);
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'schedule.slot_added',
            entityType: 'Group',
            entityId: groupId,
            organizationId: group.organizationId,
            branchId: group.branchId,
            data: slot,
            client,
          },
          tx,
        );
        return {
          id: row.id,
          dayOfWeek: row.dayOfWeek,
          startMinute: row.startMinute,
          endMinute: row.endMinute,
        };
      });
    } catch (error) {
      throw scheduleConflict(error) ?? error;
    }
  }

  /**
   * Архивация слота. Слот, выбранный в действующих условиях услуг, не архивируется: детей нужно
   * сначала перевести на другие дни (изменение условий), иначе их дни потеряют связь с расписанием.
   */
  async archiveSlot(
    ctx: AccessContext,
    user: RequestUser,
    groupId: string,
    slotId: string,
    client: ClientInfo,
  ) {
    const group = await this.loadManagedGroup(ctx, groupId);
    const slot = await this.prisma.scheduleSlot.findFirst({
      where: { id: slotId, groupId, archivedAt: null },
    });
    if (!slot) throw AppException.notFound('Занятие не найдено');
    const used = await this.prisma.childServiceConditionSlot.count({
      where: { slotId, condition: { validTo: null, service: { status: 'ACTIVE' } } },
    });
    if (used > 0)
      throw AppException.conflict(
        `Этот день выбран в ${used} действующих услугах: сначала измените их условия (список детей — GET /groups/${groupId}/slots/${slotId}/impact)`,
      );
    const branch = await this.prisma.branch.findUniqueOrThrow({
      where: { id: group.branchId },
      select: { timeZone: true },
    });
    const today = todayIn(branch.timeZone);
    const effectiveFrom = dateOnly(slot.effectiveFrom);
    // Версия шаблона действует до вчерашнего дня; прошлые занятия не меняются (ТЗ 2.1.23).
    const lastDay =
      addDays(today, -1) >= effectiveFrom ? addDays(today, -1) : addDays(effectiveFrom, -1);
    await this.prisma.$transaction(async (tx: Tx) => {
      await tx.scheduleSlot.update({
        where: { id: slotId },
        data: { archivedAt: new Date(), effectiveTo: parseDateOnly(lastDay) },
      });
      await this.generator.dropUntouchedFuture(tx, [slotId], today);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'schedule.slot_archived',
          entityType: 'Group',
          entityId: groupId,
          organizationId: group.organizationId,
          branchId: group.branchId,
          data: { slotId, dayOfWeek: slot.dayOfWeek, startMinute: slot.startMinute },
          client,
        },
        tx,
      );
    });
  }
}

export { GROUP_INCLUDE };
