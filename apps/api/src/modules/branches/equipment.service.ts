import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type PermissionCode,
  type EquipmentCategoryView,
  type EquipmentItemView,
  type EquipmentListResponse,
  type EquipmentMovementView,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { assertUpload, type UploadedFileLike } from '../children-parents/shared/file-validation.js';
import { dateOnly, parseDateOnly, todayIso } from '../children-parents/shared/normalize.js';
import { isRealDate } from '../children-parents/shared/validation.js';
import { ImageProcessingService } from '../storage/image-processing.service.js';
import { StorageService } from '../storage/storage.service.js';
import { BranchAccess } from './branch-access.js';
import type {
  CreateEquipmentDto,
  EquipmentCategoryDto,
  EquipmentListQueryDto,
  MoveEquipmentDto,
  UpdateEquipmentCategoryDto,
  UpdateEquipmentDto,
} from './branches.dto.js';

type Tx = Prisma.TransactionClient;
const person = { select: { id: true, fullName: true } } as const;
const ITEM_INCLUDE = {
  branch: { select: { id: true, name: true } },
  hall: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  createdBy: person,
} satisfies Prisma.EquipmentItemInclude;
type ItemRow = Prisma.EquipmentItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

function toView(r: ItemRow): EquipmentItemView {
  return {
    id: r.id,
    organizationId: r.organizationId,
    branch: r.branch,
    hall: r.hall,
    category: r.category,
    kind: r.kind,
    name: r.name,
    inventoryNumber: r.inventoryNumber,
    quantity: r.quantity,
    unit: r.unit,
    condition: r.condition,
    status: r.status,
    receivedOn: r.receivedOn ? dateOnly(r.receivedOn) : null,
    comment: r.comment,
    hasPhoto: r.photoFileId !== null,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Нарушение уникальности (имя ограничения/поля ищется в тексте ошибки драйвера). */
function uniqueViolation(error: unknown, needle: string): boolean {
  const e = error as { code?: string; message?: string; meta?: unknown };
  const text = `${e?.code ?? ''} ${e?.message ?? ''} ${JSON.stringify(e?.meta ?? {})}`;
  return text.includes(needle);
}

/**
 * Инвентарный учёт оснащения (ТЗ 2.1.17): единицы (индивидуальный номер) и количественные партии,
 * перемещения между филиалами и залами с историей. Без стоимости, износа и амортизации.
 */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly access: BranchAccess,
    private readonly storage: StorageService,
    private readonly images: ImageProcessingService,
  ) {}

  // ---------------------------------------------------------------------------
  // Категории — справочник сети
  // ---------------------------------------------------------------------------
  async categories(includeArchived = false): Promise<EquipmentCategoryView[]> {
    return this.prisma.equipmentCategory.findMany({
      where: includeArchived ? {} : { status: 'ACTIVE' },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sortOrder: true, status: true },
    });
  }

  private assertNetwork(ctx: AccessContext) {
    if (!ctx.canAccess(PERMISSIONS.EQUIPMENT_MANAGE, {}))
      throw AppException.forbidden('Справочник категорий ведётся на уровне сети');
  }

  async createCategory(
    ctx: AccessContext,
    user: RequestUser,
    dto: EquipmentCategoryDto,
    client: ClientInfo,
  ) {
    this.assertNetwork(ctx);
    if (
      await this.prisma.equipmentCategory.findFirst({
        where: { name: { equals: dto.name, mode: 'insensitive' } },
      })
    )
      throw AppException.conflict('Категория с таким названием уже есть');
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.equipmentCategory.create({
        data: { name: dto.name, sortOrder: dto.sortOrder ?? 0 },
        select: { id: true, name: true, sortOrder: true, status: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'equipment_category.created',
          entityType: 'EquipmentCategory',
          entityId: row.id,
          data: { ...dto },
          client,
        },
        tx,
      );
      return row;
    });
  }

  async updateCategory(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateEquipmentCategoryDto,
    client: ClientInfo,
  ) {
    this.assertNetwork(ctx);
    const current = await this.prisma.equipmentCategory.findUnique({ where: { id } });
    if (!current) throw AppException.notFound('Категория не найдена');
    if (dto.name && dto.name.toLowerCase() !== current.name.toLowerCase()) {
      const dup = await this.prisma.equipmentCategory.findFirst({
        where: { id: { not: id }, name: { equals: dto.name, mode: 'insensitive' } },
      });
      if (dup) throw AppException.conflict('Категория с таким названием уже есть');
    }
    return this.prisma.$transaction(async (tx: Tx) => {
      const row = await tx.equipmentCategory.update({
        where: { id },
        data: dto,
        select: { id: true, name: true, sortOrder: true, status: true },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'equipment_category.updated',
          entityType: 'EquipmentCategory',
          entityId: id,
          data: { ...dto },
          client,
        },
        tx,
      );
      return row;
    });
  }

  // ---------------------------------------------------------------------------
  // Реестр
  // ---------------------------------------------------------------------------
  async list(
    ctx: AccessContext,
    branchId: string,
    q: EquipmentListQueryDto,
  ): Promise<EquipmentListResponse> {
    const b = await this.access.assert(ctx, branchId, PERMISSIONS.EQUIPMENT_READ);
    const search = q.search?.trim();
    const where: Prisma.EquipmentItemWhereInput = {
      branchId,
      status: q.status ?? 'ACTIVE',
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.hallId ? { hallId: q.hallId } : {}),
      ...(q.condition ? { condition: q.condition } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.includeEmpty ? {} : { quantity: { gt: 0 } }),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { inventoryNumber: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const [total, rows] = await Promise.all([
      this.prisma.equipmentItem.count({ where }),
      this.prisma.equipmentItem.findMany({
        where,
        include: ITEM_INCLUDE,
        orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: rows.map(toView),
      meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      abilities: {
        manage: this.access.can(ctx, PERMISSIONS.EQUIPMENT_MANAGE, b),
        move: this.access.can(ctx, PERMISSIONS.EQUIPMENT_MOVE, b),
      },
    };
  }

  private async loadItem(
    ctx: AccessContext,
    id: string,
    permission: PermissionCode = PERMISSIONS.EQUIPMENT_READ,
  ) {
    const item = await this.prisma.equipmentItem.findUnique({
      where: { id },
      include: ITEM_INCLUDE,
    });
    const scope = item ? { id: item.branchId, organizationId: item.organizationId } : null;
    if (!item || !scope || !this.access.can(ctx, PERMISSIONS.EQUIPMENT_READ, scope))
      throw AppException.notFound('Позиция не найдена');
    if (!this.access.can(ctx, permission, scope)) throw AppException.forbidden();
    return item;
  }

  async get(ctx: AccessContext, id: string) {
    return toView(await this.loadItem(ctx, id));
  }

  private async assertHall(
    db: Tx | PrismaService,
    hallId: string | null | undefined,
    branchId: string,
  ) {
    if (!hallId) return;
    const hall = await db.hall.findFirst({ where: { id: hallId, branchId } });
    if (!hall) throw AppException.badRequest('Зал не относится к филиалу');
    if (hall.status !== 'ACTIVE') throw AppException.badRequest('Зал не используется');
  }

  private async assertCategory(id: string) {
    const cat = await this.prisma.equipmentCategory.findFirst({ where: { id, status: 'ACTIVE' } });
    if (!cat) throw AppException.badRequest('Категория не найдена или в архиве');
  }

  private duplicateNumber(error: unknown) {
    if (uniqueViolation(error, 'equipment_items_unit_number_uniq'))
      return AppException.conflict('Инвентарный номер уже используется в организации');
    return null;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    branchId: string,
    dto: CreateEquipmentDto,
    client: ClientInfo,
  ) {
    const b = await this.access.assert(ctx, branchId, PERMISSIONS.EQUIPMENT_MANAGE);
    if (b.status !== 'ACTIVE') throw AppException.conflict('Филиал в архиве');
    await this.assertCategory(dto.categoryId);
    await this.assertHall(this.prisma, dto.hallId, branchId);
    const number = dto.inventoryNumber?.trim() || null;
    if (dto.kind === 'UNIT') {
      if (!number)
        throw AppException.badRequest('Для инвентарной единицы укажите инвентарный номер');
      if (dto.quantity !== 1) throw AppException.badRequest('Инвентарная единица — количество 1');
    }
    if (dto.receivedOn && (!isRealDate(dto.receivedOn) || dto.receivedOn > todayIso()))
      throw AppException.badRequest('Некорректная дата поступления');
    try {
      const id = await this.prisma.$transaction(async (tx: Tx) => {
        const row = await tx.equipmentItem.create({
          data: {
            organizationId: b.organizationId,
            branchId,
            hallId: dto.hallId ?? null,
            categoryId: dto.categoryId,
            kind: dto.kind,
            name: dto.name,
            inventoryNumber: number,
            quantity: dto.quantity,
            unit: dto.unit ?? 'шт.',
            condition: dto.condition,
            receivedOn: dto.receivedOn ? parseDateOnly(dto.receivedOn) : null,
            comment: dto.comment ?? null,
            createdById: user.id,
            updatedById: user.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'equipment.created',
            entityType: 'EquipmentItem',
            entityId: row.id,
            organizationId: b.organizationId,
            branchId,
            data: {
              name: dto.name,
              kind: dto.kind,
              inventoryNumber: number,
              quantity: dto.quantity,
              condition: dto.condition,
            },
            client,
          },
          tx,
        );
        return row.id;
      });
      return this.get(ctx, id);
    } catch (error) {
      throw this.duplicateNumber(error) ?? error;
    }
  }

  async update(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: UpdateEquipmentDto,
    client: ClientInfo,
  ) {
    const item = await this.loadItem(ctx, id, PERMISSIONS.EQUIPMENT_MANAGE);
    if (dto.categoryId) await this.assertCategory(dto.categoryId);
    const reason = dto.reason?.trim() || null;
    if (dto.quantity !== undefined) {
      if (item.kind === 'UNIT') throw AppException.badRequest('Количество единицы не меняется');
      if (dto.quantity !== item.quantity && !reason)
        throw AppException.badRequest('Укажите причину изменения количества (пересчёт)');
    }
    if (dto.status && dto.status !== item.status && !reason)
      throw AppException.badRequest('Укажите причину смены статуса');
    if (dto.inventoryNumber !== undefined && item.kind === 'UNIT' && !dto.inventoryNumber?.trim())
      throw AppException.badRequest('У инвентарной единицы должен быть номер');
    if (dto.receivedOn && (!isRealDate(dto.receivedOn) || dto.receivedOn > todayIso()))
      throw AppException.badRequest('Некорректная дата поступления');
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of [
      'categoryId',
      'name',
      'inventoryNumber',
      'unit',
      'condition',
      'comment',
      'quantity',
      'status',
      'receivedOn',
    ] as const) {
      if (dto[key] === undefined) continue;
      const prev =
        key === 'receivedOn'
          ? item.receivedOn
            ? dateOnly(item.receivedOn)
            : null
          : (item[key] as unknown);
      if (prev !== dto[key]) changes[key] = { from: prev ?? null, to: dto[key] ?? null };
    }
    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        // Количество — только при неизменном остатке на момент записи (без гонки с перемещением).
        const updated = await tx.equipmentItem.updateMany({
          where: { id, quantity: item.quantity, updatedAt: item.updatedAt },
          data: {
            ...(dto.categoryId ? { categoryId: dto.categoryId } : {}),
            ...(dto.name ? { name: dto.name } : {}),
            ...(dto.inventoryNumber !== undefined
              ? { inventoryNumber: dto.inventoryNumber?.trim() || null }
              : {}),
            ...(dto.unit ? { unit: dto.unit } : {}),
            ...(dto.condition ? { condition: dto.condition } : {}),
            ...(dto.comment !== undefined ? { comment: dto.comment } : {}),
            ...(dto.quantity !== undefined ? { quantity: dto.quantity } : {}),
            ...(dto.status ? { status: dto.status } : {}),
            ...(dto.receivedOn !== undefined
              ? { receivedOn: dto.receivedOn ? parseDateOnly(dto.receivedOn) : null }
              : {}),
            updatedById: user.id,
          },
        });
        if (updated.count !== 1)
          throw AppException.conflict('Позиция изменилась. Обновите список.');
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'equipment.updated',
            entityType: 'EquipmentItem',
            entityId: id,
            organizationId: item.organizationId,
            branchId: item.branchId,
            data: { changes, reason },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      throw this.duplicateNumber(error) ?? error;
    }
    return this.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Перемещение (ТЗ 2.1.17)
  // ---------------------------------------------------------------------------
  /**
   * Атомарно: уменьшение остатка источника и поступление в филиал-получатель — одна транзакция
   * с блокировкой строки. Единица перемещается целиком (тот же инвентарный номер); партия —
   * частью количества (в совпадающую партию получателя или новую позицию). Повтор с тем же
   * ключом возвращает уже выполненное перемещение и ничего не меняет.
   */
  async move(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: MoveEquipmentDto,
    client: ClientInfo,
  ) {
    const existing = await this.prisma.equipmentMovement.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (existing) {
      if (existing.sourceItemId !== id)
        throw AppException.conflict('Ключ операции уже использован');
      return this.movementView(existing.id);
    }
    const item = await this.loadItem(ctx, id, PERMISSIONS.EQUIPMENT_MOVE);
    if (!isRealDate(dto.movedOn) || dto.movedOn > todayIso())
      throw AppException.badRequest('Дата перемещения — не в будущем');
    const target = await this.prisma.branch.findUnique({
      where: { id: dto.toBranchId },
      select: { id: true, organizationId: true, status: true },
    });
    if (!target || !this.access.can(ctx, PERMISSIONS.EQUIPMENT_MOVE, target))
      throw AppException.forbidden('Нет прав на перемещение в выбранный филиал');
    if (target.organizationId !== item.organizationId)
      throw AppException.badRequest('Перемещение — только между филиалами одной организации');
    if (target.status !== 'ACTIVE') throw AppException.badRequest('Филиал-получатель в архиве');
    const toHallId = dto.toHallId ?? null;
    await this.assertHall(this.prisma, toHallId, target.id);
    if (target.id === item.branchId && toHallId === item.hallId)
      throw AppException.badRequest('Выберите другой филиал или зал');
    if (item.kind === 'UNIT' && dto.quantity !== 1)
      throw AppException.badRequest('Инвентарная единица перемещается целиком (количество 1)');

    try {
      const movementId = await this.prisma.$transaction(async (tx: Tx) => {
        await tx.$queryRaw`SELECT id FROM equipment_items WHERE id = ${id}::uuid FOR UPDATE`;
        const source = await tx.equipmentItem.findUniqueOrThrow({ where: { id } });
        if (source.status !== 'ACTIVE') throw AppException.conflict('Позиция в архиве');
        if (source.branchId !== item.branchId)
          throw AppException.conflict('Позиция уже перемещена. Обновите список.');
        if (dto.quantity > source.quantity)
          throw AppException.badRequest(
            `Нельзя переместить больше остатка (${source.quantity} ${source.unit})`,
          );
        let targetItemId: string;
        if (source.kind === 'UNIT') {
          await tx.equipmentItem.update({
            where: { id },
            data: { branchId: target.id, hallId: toHallId, updatedById: user.id },
          });
          targetItemId = id;
        } else {
          await tx.equipmentItem.update({
            where: { id },
            data: { quantity: { decrement: dto.quantity }, updatedById: user.id },
          });
          const match = await tx.equipmentItem.findFirst({
            where: {
              id: { not: id },
              organizationId: source.organizationId,
              branchId: target.id,
              hallId: toHallId,
              kind: 'BATCH',
              status: 'ACTIVE',
              categoryId: source.categoryId,
              name: source.name,
              unit: source.unit,
              condition: source.condition,
              inventoryNumber: source.inventoryNumber,
            },
          });
          if (match) {
            await tx.equipmentItem.update({
              where: { id: match.id },
              data: { quantity: { increment: dto.quantity }, updatedById: user.id },
            });
            targetItemId = match.id;
          } else {
            const created = await tx.equipmentItem.create({
              data: {
                organizationId: source.organizationId,
                branchId: target.id,
                hallId: toHallId,
                categoryId: source.categoryId,
                kind: 'BATCH',
                name: source.name,
                inventoryNumber: source.inventoryNumber,
                quantity: dto.quantity,
                unit: source.unit,
                condition: source.condition,
                receivedOn: parseDateOnly(dto.movedOn),
                comment: source.comment,
                createdById: user.id,
                updatedById: user.id,
              },
            });
            targetItemId = created.id;
          }
        }
        const movement = await tx.equipmentMovement.create({
          data: {
            organizationId: source.organizationId,
            sourceItemId: id,
            targetItemId,
            fromBranchId: source.branchId,
            toBranchId: target.id,
            fromHallId: source.hallId,
            toHallId,
            quantity: dto.quantity,
            movedOn: parseDateOnly(dto.movedOn),
            reason: dto.reason,
            comment: dto.comment?.trim() || null,
            requestKey: dto.requestKey,
            createdById: user.id,
          },
        });
        const data = {
          movementId: movement.id,
          fromBranchId: source.branchId,
          toBranchId: target.id,
          quantity: dto.quantity,
          reason: dto.reason,
        };
        const entries: [string, string][] =
          targetItemId === id
            ? [[id, target.id]]
            : [
                [id, source.branchId],
                [targetItemId, target.id],
              ];
        for (const [entityId, branchId] of entries)
          await this.audit.record(
            {
              actorUserId: user.id,
              action: 'equipment.moved',
              entityType: 'EquipmentItem',
              entityId,
              organizationId: source.organizationId,
              branchId,
              data,
              client,
            },
            tx,
          );
        return movement.id;
      });
      return this.movementView(movementId);
    } catch (error) {
      // Параллельный повтор с тем же ключом — возвращаем уже выполненную операцию.
      if (uniqueViolation(error, 'request_key')) {
        const done = await this.prisma.equipmentMovement.findUnique({
          where: { requestKey: dto.requestKey },
        });
        if (done) return this.movementView(done.id);
      }
      throw error;
    }
  }

  private readonly MOVEMENT_INCLUDE = {
    sourceItem: { select: { name: true, unit: true } },
    fromBranch: { select: { id: true, name: true } },
    toBranch: { select: { id: true, name: true } },
    createdBy: person,
  } satisfies Prisma.EquipmentMovementInclude;

  private async halls(ids: (string | null)[]) {
    const list = ids.filter((x): x is string => !!x);
    const rows = list.length
      ? await this.prisma.hall.findMany({
          where: { id: { in: list } },
          select: { id: true, name: true },
        })
      : [];
    return new Map(rows.map((h) => [h.id, h]));
  }

  private toMovementViews(
    rows: Prisma.EquipmentMovementGetPayload<{ include: EquipmentService['MOVEMENT_INCLUDE'] }>[],
    halls: Map<string, { id: string; name: string }>,
  ): EquipmentMovementView[] {
    return rows.map((m) => ({
      id: m.id,
      sourceItemId: m.sourceItemId,
      targetItemId: m.targetItemId,
      itemName: m.sourceItem.name,
      from: { branch: m.fromBranch, hall: m.fromHallId ? (halls.get(m.fromHallId) ?? null) : null },
      to: { branch: m.toBranch, hall: m.toHallId ? (halls.get(m.toHallId) ?? null) : null },
      quantity: m.quantity,
      unit: m.sourceItem.unit,
      movedOn: dateOnly(m.movedOn),
      reason: m.reason,
      comment: m.comment,
      createdBy: m.createdBy,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  private async movementView(id: string): Promise<EquipmentMovementView> {
    const m = await this.prisma.equipmentMovement.findUniqueOrThrow({
      where: { id },
      include: this.MOVEMENT_INCLUDE,
    });
    return this.toMovementViews([m], await this.halls([m.fromHallId, m.toHallId]))[0]!;
  }

  /** История позиции: перемещения (откуда, куда, сколько, когда, кто, основание) и изменения. */
  async history(ctx: AccessContext, id: string) {
    const item = await this.loadItem(ctx, id);
    const [moves, events] = await Promise.all([
      this.prisma.equipmentMovement.findMany({
        where: { OR: [{ sourceItemId: id }, { targetItemId: id }] },
        orderBy: { createdAt: 'desc' },
        include: this.MOVEMENT_INCLUDE,
      }),
      this.prisma.auditLog.findMany({
        where: { entityType: 'EquipmentItem', entityId: item.id },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, action: true, diff: true, createdAt: true, actor: person },
      }),
    ]);
    const halls = await this.halls(moves.flatMap((m) => [m.fromHallId, m.toHallId]));
    return {
      item: toView(item),
      movements: this.toMovementViews(moves, halls),
      events: events.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    };
  }

  /** Перемещения филиала (входящие и исходящие). */
  async branchMovements(ctx: AccessContext, branchId: string) {
    await this.access.assert(ctx, branchId, PERMISSIONS.EQUIPMENT_READ);
    const rows = await this.prisma.equipmentMovement.findMany({
      where: { OR: [{ fromBranchId: branchId }, { toBranchId: branchId }] },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: this.MOVEMENT_INCLUDE,
    });
    return this.toMovementViews(
      rows,
      await this.halls(rows.flatMap((m) => [m.fromHallId, m.toHallId])),
    );
  }

  // ---------------------------------------------------------------------------
  // Фото позиции
  // ---------------------------------------------------------------------------
  async uploadPhoto(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    file: UploadedFileLike | undefined,
    client: ClientInfo,
  ) {
    const item = await this.loadItem(ctx, id, PERMISSIONS.EQUIPMENT_MANAGE);
    const detected = assertUpload(file, ['image/jpeg', 'image/png']);
    const processed = await this.images.process(
      (file as UploadedFileLike).buffer,
      detected,
      'photo',
    );
    const key = this.storage.buildObjectKey({
      organizationId: item.organizationId,
      branchId: item.branchId,
      category: 'equipment-photos',
    });
    await this.storage.putObject(key, processed.buffer, processed.mime);
    try {
      await this.prisma.$transaction(async (tx: Tx) => {
        const stored = await tx.storedFile.create({
          data: {
            organizationId: item.organizationId,
            storageKey: key,
            originalName: 'equipment-photo',
            contentType: processed.mime,
            sizeBytes: processed.buffer.length,
            checksumSha256: createHash('sha256').update(processed.buffer).digest('hex'),
            category: 'equipment-photo',
            uploadedById: user.id,
          },
        });
        await tx.equipmentItem.update({
          where: { id },
          data: { photoFileId: stored.id, updatedById: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'equipment.photo_updated',
            entityType: 'EquipmentItem',
            entityId: id,
            organizationId: item.organizationId,
            branchId: item.branchId,
            data: { fileId: stored.id, previousFileId: item.photoFileId },
            client,
          },
          tx,
        );
      });
    } catch (error) {
      await this.storage.deleteObject(key).catch(() => undefined);
      throw error;
    }
    return this.get(ctx, id);
  }

  async photoContent(ctx: AccessContext, id: string) {
    const item = await this.loadItem(ctx, id);
    if (!item.photoFileId) throw AppException.notFound('Фото не загружено');
    const file = await this.prisma.storedFile.findUniqueOrThrow({
      where: { id: item.photoFileId },
    });
    return {
      ...(await this.storage.getObjectStream(file.storageKey)),
      contentType: file.contentType,
    };
  }
}
