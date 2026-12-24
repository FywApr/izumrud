import { Injectable } from '@nestjs/common';
import {
  OPEN_CHANGE_REQUEST_STATUSES,
  PERMISSIONS,
  type ChangeConditionsInput,
  type ChildStatus,
  type PermissionCode,
  type ServiceConditionView,
  type ServiceListItem,
  type ServiceSegmentInfo,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { dateOnly, fullName } from '../../children-parents/shared/normalize.js';

type Tx = Prisma.TransactionClient;

export const CONDITION_INCLUDE = {
  branch: { select: { id: true, name: true } },
  group: { select: { id: true, name: true } },
  coach: { select: { id: true, fullName: true } },
  tariff: { select: { id: true, name: true, category: true, priceByCoachCategory: true } },
  surchargeOption: { select: { id: true, name: true, amount: true } },
  relativeChild: { select: { id: true, lastName: true, firstName: true, middleName: true } },
  createdBy: { select: { id: true, fullName: true } },
  slots: {
    orderBy: { dayOfWeek: 'asc' },
    select: {
      slotId: true,
      dayOfWeek: true,
      startMinute: true,
      endMinute: true,
      childStartMinute: true,
      childEndMinute: true,
    },
  },
} satisfies Prisma.ChildServiceConditionInclude;

export const SERVICE_LIST_INCLUDE = {
  tariff: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
  group: { select: { id: true, name: true } },
  coach: { select: { id: true, fullName: true } },
  conditions: { where: { validTo: null }, include: CONDITION_INCLUDE, take: 1 },
  changeRequests: {
    where: { status: { in: [...OPEN_CHANGE_REQUEST_STATUSES] } },
    select: { id: true },
    take: 1,
  },
  sale: { select: { responsibleAdmin: { select: { id: true, fullName: true } } } },
} satisfies Prisma.ChildServiceInclude;

export type ConditionRow = Prisma.ChildServiceConditionGetPayload<{
  include: typeof CONDITION_INCLUDE;
}>;
type ServiceListRow = Prisma.ChildServiceGetPayload<{ include: typeof SERVICE_LIST_INCLUDE }>;

const money = (d: Prisma.Decimal) => d.toFixed(2);

export function toConditionView(c: ConditionRow): ServiceConditionView {
  return {
    id: c.id,
    version: c.version,
    kind: c.kind,
    validFrom: dateOnly(c.validFrom),
    validTo: c.validTo ? dateOnly(c.validTo) : null,
    branch: c.branch,
    group: c.group,
    coach: c.coach,
    tariff: { id: c.tariff.id, name: c.tariff.name, category: c.tariff.category },
    tariffSnapshot: c.tariffSnapshot as ServiceConditionView['tariffSnapshot'],
    // Категория тренера показывается только у тарифов с ценой по категории (Замечания, раздел 2);
    // в tariffSnapshot она сохраняется для истории.
    coachCategory: c.tariff.priceByCoachCategory
      ? ((c.tariffSnapshot as ServiceConditionView['tariffSnapshot']).coachCategory ?? null)
      : null,
    paymentType: c.paymentType,
    surchargeOption: c.surchargeOption
      ? {
          id: c.surchargeOption.id,
          name: c.surchargeOption.name,
          amount: money(c.surchargeOption.amount),
        }
      : null,
    durationMonths: c.durationMonths,
    slots: c.slots,
    currency: 'KZT',
    basePrice: money(c.basePrice),
    discountType: c.discountType,
    discountPercent: c.discountPercent.toFixed(2),
    discountAmount: money(c.discountAmount),
    discountValidUntil: c.discountValidUntil ? dateOnly(c.discountValidUntil) : null,
    discountRelative: c.relativeChild
      ? { id: c.relativeChild.id, fullName: fullName(c.relativeChild) }
      : null,
    discountReason: c.discountReason,
    surchargeAmount: money(c.surchargeAmount),
    finalPrice: money(c.finalPrice),
    voucherFundingAmount: money(c.voucherFundingAmount),
    parentAmount: money(c.parentAmount),
    reason: c.reason,
    createdBy: c.createdBy,
    createdAt: c.createdAt.toISOString(),
  };
}

export function toServiceListItem(row: ServiceListRow): ServiceListItem {
  const current = row.conditions[0];
  if (!current) throw new Error(`У услуги ${row.id} нет открытой версии условий`);
  const view = toConditionView(current);
  return {
    id: row.id,
    childId: row.childId,
    status: row.status,
    category: row.category,
    tariff: row.tariff,
    branch: row.branch,
    group: row.group,
    coach: row.coach,
    startDate: dateOnly(row.startDate),
    plannedEndDate: row.plannedEndDate ? dateOnly(row.plannedEndDate) : null,
    endedOn: row.endedOn ? dateOnly(row.endedOn) : null,
    endReason: row.endReason,
    saleType: row.saleType,
    paymentType: row.paymentType,
    saleResponsibleAdmin: row.sale?.responsibleAdmin ?? null,
    current: {
      slots: view.slots,
      finalPrice: view.finalPrice,
      parentAmount: view.parentAmount,
      voucherFundingAmount: view.voucherFundingAmount,
      discountType: view.discountType,
      validFrom: view.validFrom,
    },
    openChangeRequestId: row.changeRequests[0]?.id ?? null,
    segment: null,
  };
}

/**
 * Сегменты услуги по версиям условий (ADR-086): новый сегмент начинается с версии `TRANSFER`.
 * Возвращает null для услуги без переводов. Закрытые сегменты становятся строками «завершённых»
 * (та же услуга, прежние группа/тренер/тариф, границы — даты версий); последняя строка остаётся
 * действующей/завершённой услугой с сегментом `isCurrent`. Деньги и записи услуги не меняются.
 */
export function buildServiceSegments(
  row: ServiceListRow,
  conditions: readonly ConditionRow[],
  transfers: readonly { id: string; toConditionId: string }[],
): { closed: ServiceListItem[]; current: ServiceSegmentInfo } | null {
  if (transfers.length === 0 || conditions.length < 2) return null;
  const transferByCondition = new Map(transfers.map((t) => [t.toConditionId, t.id]));
  const groups: ConditionRow[][] = [];
  for (const c of [...conditions].sort((a, b) => a.version - b.version)) {
    if (groups.length === 0 || transferByCondition.has(c.id)) groups.push([c]);
    else groups[groups.length - 1]!.push(c);
  }
  if (groups.length < 2) return null;
  const serviceStartDate = dateOnly(row.startDate);
  const infoOf = (index: number): ServiceSegmentInfo => {
    const slice = groups[index]!;
    const first = slice[0]!;
    const last = slice[slice.length - 1]!;
    const next = groups[index + 1];
    return {
      conditionId: last.id,
      version: last.version,
      validFrom: dateOnly(first.validFrom),
      validTo: last.validTo ? dateOnly(last.validTo) : null,
      isCurrent: !next,
      endedBy: next ? 'TRANSFER' : null,
      endedByTransferId: next ? (transferByCondition.get(next[0]!.id) ?? null) : null,
      startedByTransferId: transferByCondition.get(first.id) ?? null,
      serviceStartDate,
    };
  };
  const closed: ServiceListItem[] = [];
  for (let i = 0; i < groups.length - 1; i++) {
    const slice = groups[i]!;
    const last = slice[slice.length - 1]!;
    const view = toConditionView(last);
    const info = infoOf(i);
    // Пустой интервал (перевод в день начала условий) в завершённые не выводится.
    if (info.validTo && info.validTo < info.validFrom) continue;
    closed.push({
      id: row.id,
      childId: row.childId,
      status: 'ENDED',
      category: row.category,
      tariff: { id: last.tariff.id, name: last.tariff.name },
      branch: last.branch,
      group: last.group,
      coach: last.coach,
      startDate: info.validFrom,
      plannedEndDate: info.validTo,
      endedOn: info.validTo,
      endReason: null,
      saleType: row.saleType,
      paymentType: last.paymentType,
      saleResponsibleAdmin: row.sale?.responsibleAdmin ?? null,
      current: {
        slots: view.slots,
        finalPrice: view.finalPrice,
        parentAmount: view.parentAmount,
        voucherFundingAmount: view.voucherFundingAmount,
        discountType: view.discountType,
        validFrom: view.validFrom,
      },
      openChangeRequestId: null,
      segment: info,
    });
  }
  return { closed, current: infoOf(groups.length - 1) };
}

/**
 * Для завершённой услуги «текущая» версия — последняя (закрыта датой окончания).
 * Prisma-фильтр validTo: null её не находит, поэтому дочитываем отдельно.
 */
export const SERVICE_LIST_INCLUDE_ANY = {
  ...SERVICE_LIST_INCLUDE,
  conditions: { orderBy: { version: 'desc' }, include: CONDITION_INCLUDE, take: 1 },
} satisfies Prisma.ChildServiceInclude;

export interface ServiceScope {
  id: string;
  organizationId: string;
  branchId: string;
  childId: string;
  status: 'ACTIVE' | 'ENDED';
}

export function proposedOf(value: Prisma.JsonValue): ChangeConditionsInput {
  return value as unknown as ChangeConditionsInput;
}

@Injectable()
export class ServiceSupport {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  canOnService(
    ctx: AccessContext,
    permission: PermissionCode,
    s: { organizationId: string; branchId: string },
  ) {
    return ctx.canAccess(permission, { organizationId: s.organizationId, branchId: s.branchId });
  }

  /**
   * Услуга в области доступа: без services.read в филиале услуги — 404 (IDOR), без нужного
   * разрешения — 403.
   */
  async assertService(
    ctx: AccessContext,
    id: string,
    permission: PermissionCode = PERMISSIONS.SERVICES_READ,
  ): Promise<ServiceScope> {
    const s = await this.prisma.childService.findUnique({
      where: { id },
      select: { id: true, organizationId: true, branchId: true, childId: true, status: true },
    });
    if (!s || !this.canOnService(ctx, PERMISSIONS.SERVICES_READ, s))
      throw AppException.notFound('Услуга не найдена');
    if (permission !== PERMISSIONS.SERVICES_READ && !this.canOnService(ctx, permission, s))
      throw AppException.forbidden();
    return s;
  }

  /** Сериализация операций по ребёнку: блокировка строки ребёнка до конца транзакции. */
  async lockChild(tx: Tx, childId: string) {
    await tx.$queryRaw`SELECT id FROM children WHERE id = ${childId}::uuid FOR UPDATE`;
  }

  async openCondition(tx: Tx | PrismaService, serviceId: string) {
    const c = await tx.childServiceCondition.findFirst({ where: { serviceId, validTo: null } });
    if (!c) throw AppException.conflict('У услуги нет действующих условий');
    return c;
  }

  /**
   * Автоматическая смена статуса ребёнка (ТЗ 2.1.9) внутри транзакции операции: запись,
   * история статусов с предыдущим значением и аудит.
   */
  async setChildStatus(
    tx: Tx,
    params: {
      child: { id: string; organizationId: string };
      to: ChildStatus;
      reason: string;
      user: RequestUser;
      client: ClientInfo;
      branchId: string;
    },
  ): Promise<{ from: ChildStatus; to: ChildStatus } | null> {
    const current = await tx.child.findUniqueOrThrow({
      where: { id: params.child.id },
      select: { status: true },
    });
    if (current.status === params.to) return null;
    await tx.child.update({
      where: { id: params.child.id },
      data: {
        status: params.to,
        archivedAt: params.to === 'ARCHIVED' ? new Date() : null,
        updatedById: params.user.id,
      },
    });
    await tx.childStatusHistory.create({
      data: {
        childId: params.child.id,
        previousStatus: current.status,
        newStatus: params.to,
        reason: params.reason,
        changedById: params.user.id,
      },
    });
    await this.audit.record(
      {
        actorUserId: params.user.id,
        action: 'child.status_changed',
        entityType: 'Child',
        entityId: params.child.id,
        organizationId: params.child.organizationId,
        branchId: params.branchId,
        data: {
          status: { from: current.status, to: params.to },
          reason: params.reason,
          automatic: true,
        },
        client: params.client,
      },
      tx,
    );
    return { from: current.status, to: params.to };
  }

  /** Прикрепление ребёнка к филиалу услуги (область доступа, ADR-019). */
  async attachChildToBranch(
    tx: Tx,
    child: { id: string; organizationId: string },
    branchId: string,
    userId: string,
  ) {
    await tx.childBranch.createMany({
      data: [
        { childId: child.id, branchId, organizationId: child.organizationId, createdById: userId },
      ],
      skipDuplicates: true,
    });
  }
}
