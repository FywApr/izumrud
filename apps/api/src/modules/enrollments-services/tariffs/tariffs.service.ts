import { Injectable } from '@nestjs/common';
import {
  COACH_CATEGORY_PRICED_CATEGORIES,
  PERMISSIONS,
  type CoachCategoryView,
  type PriceVersionView,
  type TariffDetail,
  type TariffListItem,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { dateOnly, parseDateOnly, todayIso } from '../../children-parents/shared/normalize.js';
import { isRealDate } from '../../children-parents/shared/validation.js';
import { selectPriceVersion } from '../domain/enrollment-rules.js';
import type {
  CoachCategoryDto,
  CreateTariffDto,
  UpdateCoachCategoryDto,
  PriceVersionInputDto,
  TariffsQueryDto,
  UpdateTariffDto,
} from './tariffs.dto.js';

type Tx = Prisma.TransactionClient;

export const TARIFF_INCLUDE = {
  direction: { select: { id: true, name: true } },
  branches: { select: { branch: { select: { id: true, name: true } } } },
  priceVersions: {
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    include: {
      branches: { select: { branch: { select: { id: true, name: true } } } },
      createdBy: { select: { id: true, fullName: true } },
      coachCategory: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TariffInclude;

export type TariffRow = Prisma.TariffGetPayload<{ include: typeof TARIFF_INCLUDE }>;

export function toPriceCandidates(row: TariffRow) {
  return row.priceVersions.map((v) => ({
    id: v.id,
    amount: v.amount,
    surchargeAmount: v.surchargeAmount,
    effectiveFrom: dateOnly(v.effectiveFrom),
    scope: v.scope,
    city: v.city,
    branchIds: v.branches.map((b) => b.branch.id),
    createdAt: v.createdAt,
    coachCategoryId: v.coachCategoryId,
  }));
}

function toVersionView(v: TariffRow['priceVersions'][number]): PriceVersionView {
  return {
    id: v.id,
    amount: v.amount.toFixed(2),
    surchargeAmount: v.surchargeAmount?.toFixed(2) ?? null,
    currency: 'KZT',
    effectiveFrom: dateOnly(v.effectiveFrom),
    scope: v.scope,
    city: v.city,
    branches: v.branches.map((b) => b.branch),
    coachCategory: v.coachCategory,
    comment: v.comment,
    createdBy: v.createdBy,
    createdAt: v.createdAt.toISOString(),
  };
}

export function toTariffListItem(row: TariffRow, today: string): TariffListItem {
  const networkOnly = toPriceCandidates(row).filter(
    (v) => v.scope === 'NETWORK' && !v.coachCategoryId,
  );
  const current = selectPriceVersion(networkOnly, { id: '', city: null }, today);
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    direction: row.direction,
    level: row.level,
    lessonsPerWeek: row.lessonsPerWeek,
    lessonsPerMonth: row.lessonsPerMonth,
    lessonDurationMinutes: row.lessonDurationMinutes,
    validityDays: row.validityDays,
    territory: row.territory,
    territoryCity: row.territoryCity,
    territoryBranches: row.branches.map((b) => b.branch),
    priceByCoachCategory: row.priceByCoachCategory,
    status: row.status,
    currentNetworkPrice: current ? current.amount.toFixed(2) : null,
    versionsCount: row.priceVersions.length,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Справочник тарифов (ТЗ 2.2.1, 2.2.2). Тарифы — каталог сети: управление требует
 * tariffs.manage в области «Сеть». Цена меняется только новой версией; оформленные услуги
 * хранят свой снимок и справочником не пересчитываются (массовый перерасчёт — модуль «Финансы»).
 */
@Injectable()
export class TariffsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertManage(ctx: AccessContext) {
    if (!ctx.canAccess(PERMISSIONS.TARIFFS_MANAGE, {}))
      throw AppException.forbidden('Справочник тарифов ведётся на уровне сети');
  }

  async list(query: TariffsQueryDto): Promise<TariffListItem[]> {
    const search = query.search?.trim();
    const rows = await this.prisma.tariff.findMany({
      where: {
        ...(query.includeArchived ? {} : { status: 'ACTIVE' }),
        ...(query.category ? { category: query.category } : {}),
        ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      include: TARIFF_INCLUDE,
    });
    const today = todayIso();
    return rows.map((row) => toTariffListItem(row, today));
  }

  async get(id: string): Promise<TariffDetail> {
    const row = await this.prisma.tariff.findUnique({ where: { id }, include: TARIFF_INCLUDE });
    if (!row) throw AppException.notFound('Тариф не найден');
    return {
      ...toTariffListItem(row, todayIso()),
      priceVersions: row.priceVersions.map(toVersionView),
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Города, указанные у филиалов (для области цены «город»). */
  async cities(): Promise<string[]> {
    const rows = await this.prisma.branch.findMany({
      where: { city: { not: null }, status: 'ACTIVE' },
      distinct: ['city'],
      select: { city: true },
      orderBy: { city: 'asc' },
    });
    return rows.map((r) => r.city as string);
  }

  private async assertBranchesExist(ids: string[]) {
    const count = await this.prisma.branch.count({ where: { id: { in: ids } } });
    if (count !== ids.length) throw AppException.badRequest('Филиал не найден');
  }

  private async validateFields(dto: CreateTariffDto | UpdateTariffDto, category: string) {
    if (dto.directionId) {
      const dir = await this.prisma.direction.findFirst({
        where: { id: dto.directionId, status: 'ACTIVE' },
      });
      if (!dir) throw AppException.badRequest('Направление не найдено или в архиве');
    }
    if (dto.territory === 'BRANCHES') {
      if (!dto.territoryBranchIds?.length)
        throw AppException.badRequest('Выберите филиалы территории тарифа');
      await this.assertBranchesExist(dto.territoryBranchIds);
    }
    if (category === 'TRIAL' && dto.lessonsPerWeek && dto.lessonsPerWeek > 1)
      throw AppException.badRequest('Пробное занятие — одно занятие');
  }

  private async validateVersion(
    category: string,
    dto: PriceVersionInputDto,
    isInitial: boolean,
    priceByCoachCategory: boolean,
  ) {
    if (!isRealDate(dto.effectiveFrom)) throw AppException.badRequest('Некорректная дата начала');
    // ТЗ 2.2.3: цена по категории тренера — версия цены относится к категории.
    if (priceByCoachCategory) {
      if (!dto.coachCategoryId)
        throw AppException.badRequest('Укажите категорию тренера для этой цены');
      const cat = await this.prisma.coachCategory.findFirst({
        where: { id: dto.coachCategoryId, status: 'ACTIVE' },
      });
      if (!cat) throw AppException.badRequest('Категория тренера не найдена или в архиве');
    } else if (dto.coachCategoryId)
      throw AppException.badRequest('Цена по категории тренера не включена для этого тарифа');
    // ТЗ 2.2.1: новая цена не меняет прошлое — версию нельзя начать задним числом.
    if (!isInitial && dto.effectiveFrom < todayIso())
      throw AppException.badRequest('Дата начала новой цены не может быть в прошлом');
    if (category === 'VOUCHER_WITH_SURCHARGE' && !dto.surchargeAmount)
      throw AppException.badRequest('Для «Ваучер с доплатой» укажите сумму доплаты');
    if (category !== 'VOUCHER_WITH_SURCHARGE' && dto.surchargeAmount)
      throw AppException.badRequest('Доплата задаётся только для «Ваучер с доплатой»');
    if (dto.scope === 'BRANCHES') {
      if (!dto.branchIds?.length) throw AppException.badRequest('Выберите филиалы цены');
      await this.assertBranchesExist(dto.branchIds);
    }
  }

  private versionData(dto: PriceVersionInputDto, userId: string) {
    return {
      amount: new Prisma.Decimal(dto.amount),
      surchargeAmount: dto.surchargeAmount ? new Prisma.Decimal(dto.surchargeAmount) : null,
      effectiveFrom: parseDateOnly(dto.effectiveFrom),
      scope: dto.scope,
      city: dto.scope === 'CITY' ? (dto.city ?? null) : null,
      comment: dto.comment ?? null,
      coachCategoryId: dto.coachCategoryId ?? null,
      createdById: userId,
      branches:
        dto.scope === 'BRANCHES'
          ? { create: (dto.branchIds ?? []).map((branchId) => ({ branchId })) }
          : undefined,
    };
  }

  async create(ctx: AccessContext, user: RequestUser, dto: CreateTariffDto, client: ClientInfo) {
    this.assertManage(ctx);
    await this.validateFields(dto, dto.category);
    const byCategory = dto.priceByCoachCategory ?? false;
    if (byCategory && !COACH_CATEGORY_PRICED_CATEGORIES.includes(dto.category))
      throw AppException.badRequest(
        'Цена по категории тренера — только для индивидуальных и дополнительных занятий',
      );
    await this.validateVersion(dto.category, dto.price, true, byCategory);
    const territory = dto.territory ?? 'NETWORK';
    const id = await this.prisma.$transaction(async (tx: Tx) => {
      const tariff = await tx.tariff.create({
        data: {
          name: dto.name,
          category: dto.category,
          directionId: dto.directionId ?? null,
          level: dto.level ?? null,
          lessonsPerWeek: dto.lessonsPerWeek ?? null,
          lessonsPerMonth: dto.lessonsPerMonth ?? null,
          lessonDurationMinutes: dto.lessonDurationMinutes ?? null,
          validityDays: dto.validityDays ?? null,
          priceByCoachCategory: byCategory,
          territory,
          territoryCity: territory === 'CITY' ? (dto.territoryCity ?? null) : null,
          branches:
            territory === 'BRANCHES'
              ? { create: (dto.territoryBranchIds ?? []).map((branchId) => ({ branchId })) }
              : undefined,
          priceVersions: { create: this.versionData(dto.price, user.id) },
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'tariff.created',
          entityType: 'Tariff',
          entityId: tariff.id,
          data: { name: dto.name, category: dto.category, price: dto.price },
          client,
        },
        tx,
      );
      return tariff.id;
    });
    return this.get(id);
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateTariffDto,
    client: ClientInfo,
  ) {
    this.assertManage(ctx);
    const current = await this.prisma.tariff.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Тариф не найден');
    await this.validateFields(dto, current.category);
    const territory = dto.territory ?? current.territory;
    await this.prisma.$transaction(async (tx: Tx) => {
      if (dto.territory !== undefined || dto.territoryBranchIds !== undefined) {
        await tx.tariffBranch.deleteMany({ where: { tariffId: id } });
        if (territory === 'BRANCHES')
          await tx.tariffBranch.createMany({
            data: (dto.territoryBranchIds ?? []).map((branchId) => ({ tariffId: id, branchId })),
          });
      }
      await tx.tariff.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.directionId !== undefined ? { directionId: dto.directionId } : {}),
          ...(dto.level !== undefined ? { level: dto.level } : {}),
          ...(dto.lessonsPerWeek !== undefined ? { lessonsPerWeek: dto.lessonsPerWeek } : {}),
          ...(dto.lessonsPerMonth !== undefined ? { lessonsPerMonth: dto.lessonsPerMonth } : {}),
          ...(dto.lessonDurationMinutes !== undefined
            ? { lessonDurationMinutes: dto.lessonDurationMinutes }
            : {}),
          ...(dto.validityDays !== undefined ? { validityDays: dto.validityDays } : {}),
          ...(dto.territory !== undefined
            ? {
                territory,
                territoryCity: territory === 'CITY' ? (dto.territoryCity ?? null) : null,
              }
            : {}),
          ...(dto.status ? { status: dto.status } : {}),
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: dto.status === 'ARCHIVED' ? 'tariff.archived' : 'tariff.updated',
          entityType: 'Tariff',
          entityId: id,
          data: { ...dto },
          client,
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** Новая версия цены (ТЗ 2.2.1). Действующие услуги не меняются — у них снимок цены. */
  async addPriceVersion(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: PriceVersionInputDto,
    client: ClientInfo,
  ) {
    this.assertManage(ctx);
    const tariff = await this.prisma.tariff.findUnique({ where: { id } });
    if (!tariff) throw AppException.notFound('Тариф не найден');
    if (tariff.status !== 'ACTIVE') throw AppException.badRequest('Тариф в архиве');
    await this.validateVersion(tariff.category, dto, false, tariff.priceByCoachCategory);
    await this.prisma.$transaction(async (tx: Tx) => {
      const version = await tx.tariffPriceVersion.create({
        data: { tariffId: id, ...this.versionData(dto, user.id) },
      });
      await tx.tariff.update({ where: { id }, data: { updatedAt: new Date() } });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'tariff.price_version_created',
          entityType: 'Tariff',
          entityId: id,
          data: { versionId: version.id, ...dto },
          client,
        },
        tx,
      );
    });
    return this.get(id);
  }

  // ---------------------------------------------------------------------------
  // Категории тренеров (ТЗ 2.2.3) — справочник сети, ведётся вместе с ценами
  // ---------------------------------------------------------------------------
  async listCoachCategories(includeArchived = false): Promise<CoachCategoryView[]> {
    return this.prisma.coachCategory.findMany({
      where: includeArchived ? {} : { status: 'ACTIVE' },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sortOrder: true, status: true },
    });
  }

  async createCoachCategory(
    ctx: AccessContext,
    user: RequestUser,
    dto: CoachCategoryDto,
    client: ClientInfo,
  ): Promise<CoachCategoryView> {
    this.assertManage(ctx);
    if (await this.prisma.coachCategory.findUnique({ where: { name: dto.name } }))
      throw AppException.conflict('Категория с таким названием уже есть');
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.coachCategory.create({
        data: { name: dto.name, sortOrder: dto.sortOrder ?? 0 },
        select: { id: true, name: true, sortOrder: true, status: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'coach_category.created',
          entityType: 'CoachCategory',
          entityId: row.id,
          data: { ...dto },
          client,
        },
        tx,
      );
      return row;
    });
  }

  async updateCoachCategory(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateCoachCategoryDto,
    client: ClientInfo,
  ): Promise<CoachCategoryView> {
    this.assertManage(ctx);
    const current = await this.prisma.coachCategory.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Категория не найдена');
    if (dto.name && dto.name !== current.name) {
      if (await this.prisma.coachCategory.findUnique({ where: { name: dto.name } }))
        throw AppException.conflict('Категория с таким названием уже есть');
    }
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.coachCategory.update({
        where: { id },
        data: dto,
        select: { id: true, name: true, sortOrder: true, status: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'coach_category.updated',
          entityType: 'CoachCategory',
          entityId: id,
          data: { ...dto },
          client,
        },
        tx,
      );
      return row;
    });
  }
}
