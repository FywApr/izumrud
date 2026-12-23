import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  weeklyScheduleError,
  type BranchDetail,
  type BranchListItem,
  type BranchListResponse,
  type OrganizationOption,
  type WeeklySchedule,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { RestrictedModeService } from '../franchise/restrictions/restricted-mode.service.js';
import { BranchAccess } from './branch-access.js';
import type {
  BranchListQueryDto,
  BranchStatusDto,
  CreateBranchDto,
  UpdateBranchDto,
} from './branches.dto.js';
import { BranchFinanceRegistry, type BranchFinanceMetrics } from './branch-finance.registry.js';
import { CapacityService, resolvePeriod, type BranchMetrics } from './capacity.service.js';

type Tx = Prisma.TransactionClient;

const BRANCH_INCLUDE = {
  organization: { select: { id: true, name: true, type: true } },
  administrator: { select: { id: true, fullName: true } },
  createdBy: { select: { id: true, fullName: true } },
  profile: { select: { status: true } },
} satisfies Prisma.BranchInclude;
type BranchRow = Prisma.BranchGetPayload<{ include: typeof BRANCH_INCLUDE }>;

const NOT_CONNECTED_FINANCE = { status: 'NOT_CONNECTED', module: 'finance' } as const;
const NOT_CONNECTED_ATTENDANCE = { status: 'NOT_CONNECTED', module: 'attendance' } as const;

function toListItem(
  row: BranchRow,
  metrics: BranchMetrics | undefined,
  finance: Map<string, BranchFinanceMetrics> | null = null,
): BranchListItem {
  const fin = finance?.get(row.id) ?? null;
  return {
    id: row.id,
    name: row.name,
    type: row.organization.type,
    organization: row.organization,
    city: row.city,
    address: row.address,
    status: row.status,
    administrator: row.administrator,
    counts: metrics?.counts ?? { halls: 0, groups: 0, children: 0, coaches: 0 },
    load: metrics?.load ?? { status: 'NO_DATA', reason: 'Нет данных' },
    // ТЗ 2.1.14: выручка (начислено за период) и задолженность — представления модуля «Финансы»;
    // без права на финансы или без модуля значения не подставляются.
    attendance: NOT_CONNECTED_ATTENDANCE,
    revenue: fin ? { status: 'AVAILABLE', data: { amount: fin.revenue } } : NOT_CONNECTED_FINANCE,
    debt: fin ? { status: 'AVAILABLE', data: { amount: fin.debt } } : NOT_CONNECTED_FINANCE,
  };
}

/** Поля карточки, которые сохраняются как есть (после проверки). */
function cardData(dto: UpdateBranchDto | CreateBranchDto) {
  if (dto.workingHours) {
    const error = weeklyScheduleError(dto.workingHours);
    if (error) throw AppException.badRequest(`Часы работы: ${error}`);
  }
  // Координаты меняются только парой: обе заданы или обе очищены.
  const latSet = dto.latitude !== undefined;
  const lngSet = dto.longitude !== undefined;
  if (latSet !== lngSet || (latSet && (dto.latitude === null) !== (dto.longitude === null)))
    throw AppException.badRequest('Укажите обе координаты или ни одной');
  const pick = <K extends keyof UpdateBranchDto>(key: K) =>
    dto[key] !== undefined ? { [key]: dto[key] } : {};
  return {
    ...pick('name'),
    ...pick('city'),
    ...pick('address'),
    ...pick('phone'),
    ...pick('email'),
    ...pick('contactPerson'),
    ...pick('comment'),
    ...pick('timeZone'),
    ...(dto.latitude !== undefined
      ? { latitude: dto.latitude === null ? null : new Prisma.Decimal(dto.latitude) }
      : {}),
    ...(dto.longitude !== undefined
      ? { longitude: dto.longitude === null ? null : new Prisma.Decimal(dto.longitude) }
      : {}),
    ...(dto.workingHours !== undefined
      ? {
          workingHours:
            dto.workingHours === null
              ? Prisma.DbNull
              : (dto.workingHours as unknown as Prisma.InputJsonValue),
        }
      : {}),
  };
}

/**
 * Реестр и карточка филиала (ТЗ 2.1.14, 2.1.15). Тип филиала — тип организации-владельца;
 * франчайзинговый филиал принадлежит организации-франчайзи (не текстовый признак).
 */
@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: BranchAccess,
    private readonly capacity: CapacityService,
    private readonly financeRegistry: BranchFinanceRegistry,
    private readonly restricted: RestrictedModeService,
  ) {}

  private financeMetrics(ctx: AccessContext, ids: string[], from: string, to: string) {
    return this.financeRegistry.current?.metrics(ctx, ids, from, to) ?? Promise.resolve(null);
  }

  // ---------------------------------------------------------------------------
  // Реестр
  // ---------------------------------------------------------------------------
  async list(ctx: AccessContext, query: BranchListQueryDto): Promise<BranchListResponse> {
    const scope = this.access.where(ctx, PERMISSIONS.BRANCHES_READ);
    if (!scope) throw AppException.forbidden();
    const period = resolvePeriod(query.from, query.to);
    const search = query.search?.trim();
    const where: Prisma.BranchWhereInput = {
      AND: [
        scope,
        query.status ? { status: query.status } : {},
        query.city ? { city: { equals: query.city, mode: 'insensitive' } } : {},
        query.type ? { organization: { type: query.type } } : {},
        query.organizationId ? { organizationId: query.organizationId } : {},
        query.administratorId ? { administratorId: query.administratorId } : {},
        search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { address: { contains: search, mode: 'insensitive' } },
                { city: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
    };
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const order = query.order ?? 'asc';
    const sort = query.sort ?? 'name';
    const [total, rows, facetRows] = await Promise.all([
      this.prisma.branch.count({ where }),
      this.prisma.branch.findMany({
        where,
        include: BRANCH_INCLUDE,
        orderBy: [
          sort === 'city' ? { city: { sort: order, nulls: 'last' } } : { [sort]: order },
          { id: 'asc' },
        ] as Prisma.BranchOrderByWithRelationInput[],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.branch.findMany({
        where: scope,
        select: { city: true, administrator: { select: { id: true, fullName: true } } },
      }),
    ]);
    const metrics = await this.capacity.metrics(
      rows.map((r) => r.id),
      period.from,
      period.to,
    );
    const admins = new Map<string, { id: string; fullName: string }>();
    for (const f of facetRows) if (f.administrator) admins.set(f.administrator.id, f.administrator);
    return {
      items: await this.financeMetrics(
        ctx,
        rows.map((r) => r.id),
        period.from,
        period.to,
      ).then((fin) => rows.map((r) => toListItem(r, metrics.get(r.id), fin))),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      period,
      facets: {
        cities: [...new Set(facetRows.map((f) => f.city).filter((c): c is string => !!c))].sort(),
        administrators: [...admins.values()].sort((a, b) => a.fullName.localeCompare(b.fullName)),
      },
      abilities: { create: ctx.has(PERMISSIONS.BRANCHES_CREATE) },
    };
  }

  /** Организации, в которых пользователь может создать филиал (своя область прав). */
  async organizations(
    ctx: AccessContext,
    type?: 'OWN' | 'FRANCHISE',
  ): Promise<OrganizationOption[]> {
    const rows = await this.prisma.organization.findMany({
      where: { status: 'ACTIVE', ...(type ? { type } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, type: true },
    });
    return rows.filter((o) => ctx.canAccess(PERMISSIONS.BRANCHES_CREATE, { organizationId: o.id }));
  }

  // ---------------------------------------------------------------------------
  // Карточка
  // ---------------------------------------------------------------------------
  async get(ctx: AccessContext, id: string, from?: string, to?: string): Promise<BranchDetail> {
    const b = await this.access.assert(ctx, id);
    const period = resolvePeriod(from, to);
    const row = await this.prisma.branch.findUniqueOrThrow({
      where: { id },
      include: BRANCH_INCLUDE,
    });
    const metrics = await this.capacity.metrics([id], period.from, period.to);
    const finance = await this.financeMetrics(ctx, [id], period.from, period.to);
    const can = (p: Parameters<AccessContext['canAccess']>[0]) => this.access.can(ctx, p, b);
    return {
      ...toListItem(row, metrics.get(id), finance),
      timeZone: row.timeZone,
      phone: row.phone,
      email: row.email,
      contactPerson: row.contactPerson,
      latitude: row.latitude?.toFixed(6) ?? null,
      longitude: row.longitude?.toFixed(6) ?? null,
      workingHours: (row.workingHours as WeeklySchedule | null) ?? null,
      comment: row.comment,
      profileStatus: row.profile?.status ?? null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      period,
      abilities: {
        update: can(PERMISSIONS.BRANCHES_UPDATE),
        changeStatus: can(PERMISSIONS.BRANCHES_STATUS),
        readProfile: can(PERMISSIONS.BRANCH_PROFILE_READ),
        manageProfile: can(PERMISSIONS.BRANCH_PROFILE_MANAGE),
        readEquipment: can(PERMISSIONS.EQUIPMENT_READ),
        manageEquipment: can(PERMISSIONS.EQUIPMENT_MANAGE),
        moveEquipment: can(PERMISSIONS.EQUIPMENT_MOVE),
        readAnalytics: can(PERMISSIONS.BRANCHES_ANALYTICS_READ),
        readGroups: can(PERMISSIONS.GROUPS_READ),
      },
    };
  }

  /**
   * Администратор филиала — действующий сотрудник с назначением доступа, покрывающим филиал
   * (сеть, его организация или сам филиал).
   */
  private async assertAdministrator(
    db: Tx | PrismaService,
    userId: string,
    branch: { id: string | null; organizationId: string },
  ) {
    const now = new Date();
    const user = await db.user.findFirst({
      where: {
        id: userId,
        status: 'ACTIVE',
        assignments: {
          some: {
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            AND: [
              {
                OR: [
                  { scopeType: 'NETWORK' },
                  { scopeType: 'ORGANIZATION', organizationId: branch.organizationId },
                  ...(branch.id ? [{ scopeType: 'BRANCH' as const, branchId: branch.id }] : []),
                ],
              },
            ],
          },
        },
      },
      select: { id: true },
    });
    if (!user) throw AppException.badRequest('Администратор должен иметь доступ к этому филиалу');
  }

  async administratorCandidates(ctx: AccessContext, organizationId: string, branchId?: string) {
    if (
      !ctx.canAccess(PERMISSIONS.BRANCHES_UPDATE, { organizationId, branchId: branchId ?? null }) &&
      !ctx.canAccess(PERMISSIONS.BRANCHES_CREATE, { organizationId })
    )
      throw AppException.forbidden();
    const now = new Date();
    return this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        assignments: {
          some: {
            validFrom: { lte: now },
            OR: [{ validTo: null }, { validTo: { gt: now } }],
            AND: [
              {
                OR: [
                  { scopeType: 'ORGANIZATION', organizationId },
                  ...(branchId ? [{ scopeType: 'BRANCH' as const, branchId }] : []),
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

  async create(ctx: AccessContext, user: RequestUser, dto: CreateBranchDto, client: ClientInfo) {
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
      select: { id: true, type: true, status: true },
    });
    // Организация вне области прав — отказ без раскрытия деталей (подмена organizationId).
    if (!org || !ctx.canAccess(PERMISSIONS.BRANCHES_CREATE, { organizationId: org.id }))
      throw AppException.forbidden('Нет прав на создание филиала в этой организации');
    if (org.status !== 'ACTIVE') throw AppException.badRequest('Организация в архиве');
    if (org.type !== dto.type)
      throw AppException.badRequest(
        dto.type === 'FRANCHISE'
          ? 'Франчайзинговый филиал создаётся в организации-франчайзи'
          : 'Собственный филиал создаётся в собственной организации',
      );
    await this.assertUniqueName(org.id, dto.name);
    if (dto.administratorId)
      await this.assertAdministrator(this.prisma, dto.administratorId, {
        id: null,
        organizationId: org.id,
      });
    const id = await this.prisma.$transaction(async (tx: Tx) => {
      // ТЗ 2.5.18: ограниченный режим франчайзи (просрочен обязательный отчёт) блокирует создание новых филиалов.
      // Проверка — в той же транзакции, что и создание.
      await this.restricted.assertNotRestricted(org.id, 'BRANCH_CREATE', tx);
      const row = await tx.branch.create({
        data: {
          ...cardData(dto),
          name: dto.name,
          organizationId: org.id,
          administratorId: dto.administratorId ?? null,
          createdById: user.id,
          updatedById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'branch.created',
          entityType: 'Branch',
          entityId: row.id,
          organizationId: org.id,
          branchId: row.id,
          data: {
            name: dto.name,
            type: org.type,
            city: dto.city ?? null,
            administratorId: dto.administratorId ?? null,
          },
          client,
        },
        tx,
      );
      return row.id;
    });
    return this.get(ctx, id);
  }

  private async assertUniqueName(organizationId: string, name: string, exceptId?: string) {
    const dup = await this.prisma.branch.findFirst({
      where: {
        organizationId,
        name: { equals: name.trim(), mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (dup) throw AppException.conflict('Филиал с таким названием уже есть в организации');
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateBranchDto,
    client: ClientInfo,
  ) {
    const b = await this.access.assert(ctx, id, PERMISSIONS.BRANCHES_UPDATE);
    const before = await this.prisma.branch.findUniqueOrThrow({ where: { id } });
    if (dto.name) await this.assertUniqueName(b.organizationId, dto.name, id);
    if (dto.administratorId)
      await this.assertAdministrator(this.prisma, dto.administratorId, {
        id,
        organizationId: b.organizationId,
      });
    const data = cardData(dto);
    await this.prisma.$transaction(async (tx: Tx) => {
      await tx.branch.update({
        where: { id },
        data: {
          ...data,
          ...(dto.administratorId !== undefined ? { administratorId: dto.administratorId } : {}),
          updatedById: user.id,
        },
      });
      // Журнал: что было и что стало по изменённым полям.
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of Object.keys(dto) as (keyof UpdateBranchDto)[]) {
        const prev = (before as unknown as Record<string, unknown>)[key];
        const next = dto[key];
        const norm = (v: unknown) => (v instanceof Prisma.Decimal ? v.toString() : v);
        if (JSON.stringify(norm(prev)) !== JSON.stringify(norm(next)))
          changes[key] = { from: norm(prev) ?? null, to: next ?? null };
      }
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'branch.updated',
          entityType: 'Branch',
          entityId: id,
          organizationId: b.organizationId,
          branchId: id,
          data: changes,
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async setStatus(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: BranchStatusDto,
    client: ClientInfo,
  ) {
    const b = await this.access.assert(ctx, id, PERMISSIONS.BRANCHES_STATUS);
    if (b.status === dto.status) throw AppException.conflict('Статус уже установлен');
    if (dto.status === 'ARCHIVED') {
      const [services, groups] = await Promise.all([
        this.prisma.childService.count({ where: { branchId: id, status: 'ACTIVE' } }),
        this.prisma.group.count({ where: { branchId: id, status: 'ACTIVE' } }),
      ]);
      if (services > 0 || groups > 0)
        throw AppException.conflict(
          `В филиале действующие услуги (${services}) или группы (${groups}): сначала переведите детей и закройте группы`,
        );
    }
    await this.prisma.$transaction(async (tx: Tx) => {
      await tx.branch.update({ where: { id }, data: { status: dto.status, updatedById: user.id } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'branch.status_changed',
          entityType: 'Branch',
          entityId: id,
          organizationId: b.organizationId,
          branchId: id,
          data: { status: { from: b.status, to: dto.status }, reason: dto.reason },
          client,
        },
        tx,
      );
    });
    return this.get(ctx, id);
  }

  async history(ctx: AccessContext, id: string) {
    const b = await this.access.assert(ctx, id);
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType: 'Branch', entityId: b.id },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        action: true,
        diff: true,
        createdAt: true,
        actor: { select: { id: true, fullName: true } },
      },
    });
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
  }
}
