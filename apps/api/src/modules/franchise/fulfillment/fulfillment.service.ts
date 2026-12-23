import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type FulfillmentChangeView,
  type FulfillmentDeliveryView,
  type FulfillmentItemRow,
  type FulfillmentSummaryView,
  type Paginated,
  type PackageItemView,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { activeFranchiseAssignmentWhere } from '../../access-control/access-control.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertNetworkScope, dateOnly, isoDate } from '../franchise-scope.js';
import { RestrictedModeService } from '../restrictions/restricted-mode.service.js';
import type {
  DeliveryConfirmDto,
  DeliveryCreateDto,
  DeliveryListQueryDto,
  DeliveryVoidDto,
  EntitlementChangeDto,
} from './fulfillment.dto.js';

type Tx = Prisma.TransactionClient;
const P = PERMISSIONS;
const D = Prisma.Decimal;

const q3 = (v: Prisma.Decimal | string) => new D(String(v).replace(',', '.'));
const fmt = (v: Prisma.Decimal) => v.toFixed(3);

export function itemView(i: Prisma.FranchisePackageItemGetPayload<object>): PackageItemView {
  return {
    id: i.id,
    position: i.position,
    kind: i.kind,
    name: i.name,
    unit: i.unit,
    quantity: fmt(i.quantity),
    dueOffsetDays: i.dueOffsetDays,
    responsible: i.responsible,
  };
}

const DELIVERY_INCLUDE = {
  item: { select: { name: true, kind: true, unit: true } },
  createdBy: { select: { fullName: true } },
  confirmation: { include: { confirmedBy: { select: { fullName: true } } } },
  void: true,
} satisfies Prisma.FranchiseDeliveryInclude;
type DeliveryRow = Prisma.FranchiseDeliveryGetPayload<{ include: typeof DELIVERY_INCLUDE }>;

export function deliveryView(d: DeliveryRow): FulfillmentDeliveryView {
  return {
    id: d.id,
    itemId: d.itemId,
    itemName: d.item.name,
    itemKind: d.item.kind,
    unit: d.item.unit,
    quantity: fmt(d.quantity),
    deliveredOn: isoDate(d.deliveredOn) as string,
    senderName: d.senderName,
    recipientName: d.recipientName,
    basis: d.basis,
    confirmed: d.confirmation !== null,
    confirmedAt: d.confirmation?.createdAt.toISOString() ?? null,
    confirmedByName: d.confirmation?.confirmedBy?.fullName ?? null,
    confirmationComment: d.confirmation?.comment ?? null,
    voided: d.void !== null,
    voidReason: d.void?.reason ?? null,
    createdAt: d.createdAt.toISOString(),
    createdByName: d.createdBy?.fullName ?? null,
  };
}

/**
 * Исполнение пакета: «положено / передано / получено / остаток» (ТЗ 2.5.17; ADR-069). Положено = количество позиции +
 * Σ зарегистрированных изменений пакета; передано = Σ неаннулированных передач; получено = Σ подтверждённых получателем
 * (для цифрового доступа — подтверждённая активация). Итог передач не превышает положенное: проверка под
 * блокировкой (организация × позиция) в транзакции + триггер БД. Склада и закупок нет.
 */
@Injectable()
export class FulfillmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly restricted: RestrictedModeService,
  ) {}

  // ---- доступ -----------------------------------------------------------------------------------

  /** Организация-франчайзи в области чтения исполнения; чужая и несуществующая — одинаковый 404. */
  async loadOrg(ctx: AccessContext, organizationId: string) {
    const org = ctx.canAccess(P.FRANCHISE_FULFILLMENT_READ, { organizationId })
      ? await this.prisma.organization.findUnique({
          where: { id: organizationId },
          select: { id: true, name: true, type: true },
        })
      : null;
    if (!org || org.type !== 'FRANCHISE') throw AppException.notFound('Организация не найдена');
    return org;
  }

  /** Передача в области чтения (чужая — 404). */
  private async loadDelivery(ctx: AccessContext, id: string, db: Tx | PrismaService = this.prisma) {
    const row = await db.franchiseDelivery.findUnique({ where: { id }, include: DELIVERY_INCLUDE });
    if (
      !row ||
      !ctx.canAccess(P.FRANCHISE_FULFILLMENT_READ, { organizationId: row.organizationId })
    )
      throw AppException.notFound('Передача не найдена');
    return row;
  }

  private async lock(tx: Tx, organizationId: string, itemId: string): Promise<void> {
    // Тот же ключ, что и в триггерах БД (franchise_delivery_limit / franchise_entitlement_guard).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId + ':' + itemId}, 0))`;
  }

  private async figures(db: Tx | PrismaService, organizationId: string, itemId: string) {
    const [item, changes, deliveries] = await Promise.all([
      db.franchisePackageItem.findUniqueOrThrow({ where: { id: itemId } }),
      db.franchiseEntitlementChange.aggregate({
        where: { organizationId, itemId },
        _sum: { delta: true },
      }),
      db.franchiseDelivery.findMany({
        where: { organizationId, itemId, void: null },
        select: { quantity: true, confirmation: { select: { id: true } } },
      }),
    ]);
    const entitled = item.quantity.plus(changes._sum.delta ?? 0);
    const delivered = deliveries.reduce((a, d) => a.plus(d.quantity), new D(0));
    const received = deliveries
      .filter((d) => d.confirmation)
      .reduce((a, d) => a.plus(d.quantity), new D(0));
    return { item, entitled, delivered, received };
  }

  /** Позиция должна принадлежать версии пакета, назначавшейся организации. */
  private async assertItemAssigned(db: Tx | PrismaService, organizationId: string, itemId: string) {
    const ok = await db.franchisePackageItem.findFirst({
      where: {
        id: itemId,
        packageVersion: { assignments: { some: { organizationId } } },
      },
      select: { id: true },
    });
    if (!ok) throw AppException.notFound('Позиция пакета не найдена у этой организации');
  }

  // ---- чтение -----------------------------------------------------------------------------------

  async packageItems(ctx: AccessContext, versionId: string): Promise<PackageItemView[]> {
    assertNetworkScope(ctx, P.FRANCHISE_READ);
    const v = await this.prisma.franchisePackageVersion.findUnique({
      where: { id: versionId },
      select: { id: true },
    });
    if (!v) throw AppException.notFound('Версия пакета не найдена');
    const rows = await this.prisma.franchisePackageItem.findMany({
      where: { packageVersionId: versionId },
      orderBy: { position: 'asc' },
    });
    return rows.map(itemView);
  }

  async summary(ctx: AccessContext, organizationId: string): Promise<FulfillmentSummaryView> {
    const org = await this.loadOrg(ctx, organizationId);
    const assignment = await this.prisma.franchisePackageAssignment.findFirst({
      where: { organizationId, ...activeFranchiseAssignmentWhere(new Date()) },
      orderBy: { validFrom: 'desc' },
    });
    const [currentItems, deliveries, changes] = await Promise.all([
      assignment
        ? this.prisma.franchisePackageItem.findMany({
            where: { packageVersionId: assignment.packageVersionId },
            orderBy: { position: 'asc' },
          })
        : Promise.resolve([]),
      this.prisma.franchiseDelivery.findMany({
        where: { organizationId, void: null },
        select: { itemId: true, quantity: true, confirmation: { select: { id: true } } },
      }),
      this.prisma.franchiseEntitlementChange.groupBy({
        by: ['itemId'],
        where: { organizationId },
        _sum: { delta: true },
      }),
    ]);
    const currentIds = new Set(currentItems.map((i) => i.id));
    // Позиции прежних версий, по которым уже были передачи, остаются видимыми (история исполнения).
    const extraIds = [...new Set(deliveries.map((d) => d.itemId))].filter(
      (id) => !currentIds.has(id),
    );
    const extra = extraIds.length
      ? await this.prisma.franchisePackageItem.findMany({
          where: { id: { in: extraIds } },
          orderBy: [{ packageVersionId: 'asc' }, { position: 'asc' }],
        })
      : [];
    const rows: FulfillmentItemRow[] = [
      ...currentItems.map((i) => [i, false] as const),
      ...extra.map((i) => [i, true] as const),
    ].map(([i, prev]) => {
      const delta = changes.find((c) => c.itemId === i.id)?._sum.delta ?? new D(0);
      const mine = deliveries.filter((d) => d.itemId === i.id);
      const entitled = i.quantity.plus(delta);
      const delivered = mine.reduce((a, d) => a.plus(d.quantity), new D(0));
      const received = mine
        .filter((d) => d.confirmation)
        .reduce((a, d) => a.plus(d.quantity), new D(0));
      let dueDate: string | null = null;
      if (!prev && assignment && i.dueOffsetDays !== null) {
        const base = new Date(assignment.validFrom);
        base.setUTCDate(base.getUTCDate() + i.dueOffsetDays);
        dueDate = base.toISOString().slice(0, 10);
      }
      return {
        ...itemView(i),
        dueDate,
        entitled: fmt(entitled),
        delivered: fmt(delivered),
        received: fmt(received),
        remaining: fmt(entitled.minus(received)),
        fromPreviousVersion: prev,
      };
    });
    return {
      organizationId,
      organizationName: org.name,
      packageVersionId: assignment?.packageVersionId ?? null,
      items: rows,
    };
  }

  async deliveries(
    ctx: AccessContext,
    organizationId: string,
    q: DeliveryListQueryDto,
  ): Promise<Paginated<FulfillmentDeliveryView>> {
    await this.loadOrg(ctx, organizationId);
    const where: Prisma.FranchiseDeliveryWhereInput = {
      organizationId,
      ...(q.itemId ? { itemId: q.itemId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.franchiseDelivery.count({ where }),
      this.prisma.franchiseDelivery.findMany({
        where,
        orderBy: [{ deliveredOn: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: DELIVERY_INCLUDE,
      }),
    ]);
    return {
      items: rows.map(deliveryView),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  async changes(ctx: AccessContext, organizationId: string): Promise<FulfillmentChangeView[]> {
    await this.loadOrg(ctx, organizationId);
    const rows = await this.prisma.franchiseEntitlementChange.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: { item: { select: { name: true } }, createdBy: { select: { fullName: true } } },
    });
    return rows.map((c) => ({
      id: c.id,
      itemId: c.itemId,
      itemName: c.item.name,
      delta: c.delta.toFixed(3),
      reason: c.reason,
      fileId: c.fileId,
      createdAt: c.createdAt.toISOString(),
      createdByName: c.createdBy?.fullName ?? null,
    }));
  }

  // ---- запись -----------------------------------------------------------------------------------

  /**
   * Регистрация передачи (частичные допустимы). Новый процесс по пакету: в ограниченном режиме — 409.
   * Идемпотентность по `requestKey` (повтор с теми же данными возвращает прежнюю запись).
   */
  async createDelivery(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: DeliveryCreateDto,
    client: ClientInfo,
  ): Promise<FulfillmentDeliveryView> {
    await this.loadOrg(ctx, organizationId);
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    const quantity = q3(dto.quantity);
    if (quantity.lte(0))
      throw AppException.validation([
        { field: 'quantity', messages: ['Количество должно быть больше нуля'] },
      ]);
    const id = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, organizationId, dto.itemId);
      if (dto.requestKey) {
        const prior = await tx.franchiseDelivery.findUnique({
          where: { organizationId_requestKey: { organizationId, requestKey: dto.requestKey } },
        });
        if (prior) {
          if (
            prior.itemId !== dto.itemId ||
            !prior.quantity.equals(quantity) ||
            isoDate(prior.deliveredOn) !== dto.deliveredOn
          )
            throw AppException.conflict('Ключ идемпотентности уже использован для другой передачи');
          return prior.id;
        }
      }
      await this.restricted.assertNotRestricted(organizationId, 'PACKAGE_PROCESS_START', tx);
      await this.assertItemAssigned(tx, organizationId, dto.itemId);
      const f = await this.figures(tx, organizationId, dto.itemId);
      const left = f.entitled.minus(f.delivered);
      if (quantity.gt(left))
        throw AppException.conflict(
          `Передача превышает положенное: осталось передать ${fmt(left)} ${f.item.unit}. Зарегистрируйте изменение пакета.`,
        );
      const created = await tx.franchiseDelivery.create({
        data: {
          organizationId,
          itemId: dto.itemId,
          quantity,
          deliveredOn: dateOnly(dto.deliveredOn) as Date,
          senderName: dto.senderName,
          recipientName: dto.recipientName,
          basis: dto.basis,
          requestKey: dto.requestKey ?? null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.fulfillment.delivery_created',
          entityType: 'FranchiseDelivery',
          entityId: created.id,
          organizationId,
          data: { itemId: dto.itemId, quantity: fmt(quantity), deliveredOn: dto.deliveredOn },
          client,
        },
        tx,
      );
      return created.id;
    });
    return deliveryView(await this.loadDelivery(ctx, id));
  }

  /** Подтверждение получения получателем (для цифрового доступа — подтверждённая активация). */
  async confirm(
    ctx: AccessContext,
    user: RequestUser,
    deliveryId: string,
    dto: DeliveryConfirmDto,
    client: ClientInfo,
  ): Promise<FulfillmentDeliveryView> {
    const d = await this.loadDelivery(ctx, deliveryId);
    if (!ctx.canAccess(P.FRANCHISE_FULFILLMENT_CONFIRM, { organizationId: d.organizationId }))
      throw AppException.forbidden();
    if (d.confirmation) return deliveryView(d);
    if (d.void) throw AppException.conflict('Передача аннулирована');
    if (d.createdById === user.id)
      throw AppException.conflict(
        'Получение подтверждает получатель, а не сотрудник, внёсший передачу',
      );
    if (d.item.kind === 'DIGITAL_ACCESS' && dto.activationConfirmed !== true)
      throw AppException.validation([
        {
          field: 'activationConfirmed',
          messages: ['Для цифрового доступа подтвердите активацию'],
        },
      ]);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.franchiseDeliveryConfirmation.create({
          data: { deliveryId, confirmedById: user.id, comment: dto.comment || null },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action:
              d.item.kind === 'DIGITAL_ACCESS'
                ? 'franchise.fulfillment.activation_confirmed'
                : 'franchise.fulfillment.receipt_confirmed',
            entityType: 'FranchiseDelivery',
            entityId: deliveryId,
            organizationId: d.organizationId,
            data: { itemId: d.itemId, quantity: fmt(d.quantity) },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      this.rethrowGuard(e);
    }
    return deliveryView(await this.loadDelivery(ctx, deliveryId));
  }

  async voidDelivery(
    ctx: AccessContext,
    user: RequestUser,
    deliveryId: string,
    dto: DeliveryVoidDto,
    client: ClientInfo,
  ): Promise<FulfillmentDeliveryView> {
    const d = await this.loadDelivery(ctx, deliveryId);
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    if (d.void) return deliveryView(d);
    if (d.confirmation) throw AppException.conflict('Подтверждённую передачу аннулировать нельзя');
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, d.organizationId, d.itemId);
        await tx.franchiseDeliveryVoid.create({
          data: { deliveryId, reason: dto.reason, voidedById: user.id },
        });
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'franchise.fulfillment.delivery_voided',
            entityType: 'FranchiseDelivery',
            entityId: deliveryId,
            organizationId: d.organizationId,
            data: { itemId: d.itemId, quantity: fmt(d.quantity) },
            client,
          },
          tx,
        );
      });
    } catch (e) {
      this.rethrowGuard(e);
    }
    return deliveryView(await this.loadDelivery(ctx, deliveryId));
  }

  /** Зарегистрированное изменение пакета по организации (± к положенному); история сохраняется. */
  async addChange(
    ctx: AccessContext,
    user: RequestUser,
    organizationId: string,
    dto: EntitlementChangeDto,
    client: ClientInfo,
  ): Promise<FulfillmentChangeView[]> {
    await this.loadOrg(ctx, organizationId);
    assertNetworkScope(ctx, P.FRANCHISE_FULFILLMENT_MANAGE);
    const delta = q3(dto.delta);
    if (delta.isZero())
      throw AppException.validation([
        { field: 'delta', messages: ['Изменение не может быть нулевым'] },
      ]);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, organizationId, dto.itemId);
      await this.assertItemAssigned(tx, organizationId, dto.itemId);
      const f = await this.figures(tx, organizationId, dto.itemId);
      const after = f.entitled.plus(delta);
      if (after.lt(0) || after.lt(f.delivered))
        throw AppException.conflict(
          `Положенное не может стать меньше уже переданного (${fmt(f.delivered)} ${f.item.unit})`,
        );
      const created = await tx.franchiseEntitlementChange.create({
        data: {
          organizationId,
          itemId: dto.itemId,
          delta,
          reason: dto.reason,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'franchise.fulfillment.entitlement_changed',
          entityType: 'FranchiseEntitlementChange',
          entityId: created.id,
          organizationId,
          data: {
            itemId: dto.itemId,
            delta: fmt(delta),
            entitledBefore: fmt(f.entitled),
            entitledAfter: fmt(after),
          },
          client,
        },
        tx,
      );
    });
    return this.changes(ctx, organizationId);
  }

  /** Ошибки триггеров БД (страховка к проверкам сервиса) → 409. */
  private rethrowGuard(e: unknown): never {
    const code = (e as { code?: string })?.code;
    const msg = String((e as { message?: string })?.message ?? '');
    if (code === 'P2002') throw AppException.conflict('Запись уже существует; обновите страницу');
    if (/confirmed delivery|voided delivery|exceeds the entitled/.test(msg))
      throw AppException.conflict('Состояние передачи изменилось; обновите страницу');
    throw e;
  }
}
