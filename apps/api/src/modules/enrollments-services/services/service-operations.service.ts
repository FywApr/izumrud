import { Injectable } from '@nestjs/common';
import {
  OPEN_CHANGE_REQUEST_STATUSES,
  PERMISSIONS,
  type ChangeConditionsInput,
  type ChangeRequestStatus,
  type ExpelResult,
  type PermissionCode,
  type SaleType,
  type ServiceDetail,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../../children-parents/shared/access.policy.js';
import { dateOnly, parseDateOnly, todayIso } from '../../children-parents/shared/normalize.js';
import { isRealDate } from '../../children-parents/shared/validation.js';
import { addDays, plannedEndDate } from '../domain/enrollment-rules.js';
import { ConditionBuilder, conditionData } from './condition-builder.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { EnrollmentsService } from './enrollments.service.js';
import { FamilyDiscountService } from '../discounts/family-discount.service.js';
import { ExpulsionsService } from './expulsions.service.js';
import { ServiceSupport, proposedOf } from './service-support.js';
import type {
  ChangeConditionsDto,
  EndServiceDto,
  ExpelDto,
  RequestActionDto,
  TransferDto,
} from './services.dto.js';

type Tx = Prisma.TransactionClient;
type Condition = Awaited<ReturnType<ServiceSupport['openCondition']>>;

/**
 * Операции с действующими услугами: завершение (ТЗ 2.1.8), отчисление (ТЗ 2.1.8, 2.1.9),
 * изменение условий (ТЗ 2.1.12) и перевод (ТЗ 2.1.13). Прежние условия не удаляются, а
 * закрываются датой; каждое действие — одна транзакция с аудитом.
 */
@Injectable()
export class ServiceOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly builder: ConditionBuilder,
    private readonly support: ServiceSupport,
    private readonly enrollments: EnrollmentsService,
    private readonly expulsions: ExpulsionsService,
    private readonly notifications: NotificationsService,
    private readonly familyDiscount: FamilyDiscountService,
  ) {}

  private assertDate(value: string, label: string) {
    if (!isRealDate(value)) throw AppException.badRequest(`Некорректная ${label}`);
  }

  private async cancelOpenRequests(tx: Tx, serviceId: string, userId: string, comment: string) {
    const open = await tx.serviceChangeRequest.findMany({
      where: { serviceId, status: { in: [...OPEN_CHANGE_REQUEST_STATUSES] } },
    });
    for (const r of open) {
      await tx.serviceChangeRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED' } });
      await tx.serviceChangeRequestEvent.create({
        data: {
          requestId: r.id,
          fromStatus: r.status,
          toStatus: 'CANCELLED',
          action: 'CANCELLED',
          comment,
          actorId: userId,
        },
      });
    }
  }

  /** Закрытие услуги датой окончания: последняя версия условий закрывается той же датой. */
  private async closeService(
    tx: Tx,
    serviceId: string,
    endDate: string,
    reason: 'COMPLETED' | 'EXPELLED',
    comment: string,
    userId: string,
    expulsionId: string | null = null,
  ) {
    const current = await this.support.openCondition(tx, serviceId);
    if (endDate < dateOnly(current.validFrom))
      throw AppException.badRequest(
        `Дата окончания раньше начала действующих условий (${dateOnly(current.validFrom)})`,
      );
    await tx.childServiceCondition.update({
      where: { id: current.id },
      data: { validTo: parseDateOnly(endDate) },
    });
    const updated = await tx.childService.updateMany({
      where: { id: serviceId, status: 'ACTIVE' },
      data: {
        status: 'ENDED',
        endedOn: parseDateOnly(endDate),
        endReason: reason,
        endComment: comment,
        endedById: userId,
        expulsionId,
      },
    });
    if (updated.count !== 1)
      throw AppException.conflict('Услуга уже завершена. Обновите карточку.');
    await this.cancelOpenRequests(tx, serviceId, userId, 'Услуга завершена');
  }

  // ---------------------------------------------------------------------------
  // Завершение одной услуги (ТЗ 2.1.8)
  // ---------------------------------------------------------------------------
  async end(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: EndServiceDto,
    client: ClientInfo,
  ): Promise<ServiceDetail> {
    const scope = await this.support.assertService(ctx, id, PERMISSIONS.SERVICES_END);
    this.assertDate(dto.endDate, 'дата окончания');
    if (scope.status !== 'ACTIVE') throw AppException.conflict('Услуга уже завершена');
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, scope.childId);
      const others = await tx.childService.count({
        where: { childId: scope.childId, status: 'ACTIVE', id: { not: id } },
      });
      // ТЗ 2.1.8: завершение одной услуги — не отчисление. Последнюю услугу закрывает «Отчислить» (Q-E5).
      if (others === 0)
        throw AppException.conflict(
          'Это последняя действующая услуга ребёнка. Для полного прекращения занятий используйте «Отчислить».',
        );
      await this.closeService(tx, id, dto.endDate, 'COMPLETED', dto.reason, user.id);
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'service.ended',
          entityType: 'ChildService',
          entityId: id,
          organizationId: scope.organizationId,
          branchId: scope.branchId,
          data: { endDate: dto.endDate, reason: dto.reason, remainingActive: others },
          client,
        },
        tx,
      );
    });
    return this.enrollments.get(ctx, id);
  }

  // ---------------------------------------------------------------------------
  // Полное отчисление (ТЗ 2.1.8, 2.1.9)
  // ---------------------------------------------------------------------------
  async expel(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: ExpelDto,
    client: ClientInfo,
  ): Promise<ExpelResult> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_READ);
    if (!this.policy.canAccessChild(ctx, PERMISSIONS.SERVICES_EXPEL, child))
      throw AppException.forbidden();
    this.assertDate(dto.endDate, 'дата отчисления');
    const { closed, expulsionId } = await this.prisma.$transaction(async (tx: Tx) => {
      // Блокировка ребёнка: повторное/параллельное отчисление не создаст второй записи и документов.
      await this.support.lockChild(tx, childId);
      const active = await tx.childService.findMany({
        where: { childId, status: 'ACTIVE' },
        orderBy: { startDate: 'asc' },
        select: { id: true, branchId: true },
      });
      if (active.length === 0) throw AppException.conflict('У ребёнка нет действующих услуг');
      // ТЗ 2.1.8: запись об отчислении — основание для документов и событие для модуля
      // «Финансы» (долг и остаток лицевого счёта сохраняются, деньги не двигаются).
      const expulsion = await tx.childExpulsion.create({
        data: {
          organizationId: child.organizationId,
          childId,
          branchId: active[0]!.branchId,
          expelledOn: parseDateOnly(dto.endDate),
          reason: dto.reason,
          createdById: user.id,
        },
      });
      for (const s of active)
        await this.closeService(
          tx,
          s.id,
          dto.endDate,
          'EXPELLED',
          dto.reason,
          user.id,
          expulsion.id,
        );
      await this.support.setChildStatus(tx, {
        child,
        to: 'EXPELLED',
        reason: dto.reason,
        user,
        client,
        branchId: active[0]!.branchId,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'child.expelled',
          entityType: 'Child',
          entityId: childId,
          organizationId: child.organizationId,
          branchId: active[0]!.branchId,
          data: {
            expulsionId: expulsion.id,
            endDate: dto.endDate,
            reason: dto.reason,
            closedServiceIds: active.map((s) => s.id),
          },
          client,
        },
        tx,
      );
      for (const s of active)
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'service.ended',
            entityType: 'ChildService',
            entityId: s.id,
            organizationId: child.organizationId,
            branchId: s.branchId,
            data: { endDate: dto.endDate, reason: dto.reason, endReason: 'EXPELLED' },
            client,
          },
          tx,
        );
      return { closed: active.map((s) => s.id), expulsionId: expulsion.id };
    });
    // С2: у брата/сестры с «Семейной» скидкой — заявка на снятие со следующего месяца и задача учётнику.
    // Идемпотентно и не блокирует отчисление: сбой повторит фоновое задание.
    await this.familyDiscount.process({ relativeChildId: childId }).catch(() => undefined);
    // Документы — после фиксации отчисления (PDF в хранилище вне транзакции БД).
    await this.expulsions.generateDocuments(ctx, user, expulsionId, client);
    return {
      ...(await this.enrollments.listForChild(ctx, childId)),
      expulsion: await this.expulsions.view(expulsionId),
      closedServiceIds: closed,
      finance: { status: 'NOT_CONNECTED', module: 'finance' },
    };
  }

  // ---------------------------------------------------------------------------
  // Перевод (ТЗ 2.1.13)
  // ---------------------------------------------------------------------------
  async transfer(
    ctx: AccessContext,
    user: RequestUser,
    id: string,
    dto: TransferDto,
    client: ClientInfo,
  ): Promise<ServiceDetail> {
    const scope = await this.support.assertService(ctx, id, PERMISSIONS.SERVICES_TRANSFER);
    const target = await this.policy.resolveBranch(
      ctx,
      dto.branchId,
      PERMISSIONS.SERVICES_TRANSFER,
    );
    this.assertDate(dto.transferDate, 'дата перевода');
    if (dto.transferDate < todayIso())
      throw AppException.badRequest('Дата перевода не может быть в прошлом');
    if (scope.status !== 'ACTIVE') throw AppException.conflict('Услуга завершена');

    await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, scope.childId);
      // ТЗ 2.1.13: повтор того же запроса (двойное нажатие, повтор сети) не создаёт второй перевод
      // и второй версии условий — возвращается результат уже выполненного перевода.
      if (dto.requestKey) {
        const done = await tx.serviceTransfer.findUnique({
          where: { serviceId_requestKey: { serviceId: id, requestKey: dto.requestKey } },
        });
        if (done) return;
      }
      const service = await tx.childService.findUniqueOrThrow({ where: { id } });
      const current = await this.support.openCondition(tx, id);
      if (dto.transferDate < dateOnly(current.validFrom))
        throw AppException.badRequest('Дата перевода раньше начала действующих условий');
      const open = await tx.serviceChangeRequest.count({
        where: { serviceId: id, status: { in: [...OPEN_CHANGE_REQUEST_STATUSES] } },
      });
      if (open > 0)
        throw AppException.conflict('По услуге есть незавершённая заявка на изменение условий');

      const { built, tariffId } = await this.buildTransferCondition(
        tx,
        { ...service, id },
        current,
        target.id,
        dto,
      );

      const next = await this.replaceCondition(tx, current, {
        kind: 'TRANSFER',
        validFrom: dto.transferDate,
        data: conditionData(built, {
          durationMonths: current.durationMonths,
          validFrom: dto.transferDate,
          reason: dto.reason,
          userId: user.id,
        }),
      });
      await tx.serviceTransfer.create({
        data: {
          serviceId: id,
          fromConditionId: current.id,
          toConditionId: next.id,
          transferDate: parseDateOnly(dto.transferDate),
          fromBranchId: current.branchId,
          toBranchId: built.branch.id,
          fromGroupId: current.groupId,
          toGroupId: built.group?.id ?? null,
          fromCoachId: current.coachId,
          toCoachId: built.coachId,
          reason: dto.reason,
          requestKey: dto.requestKey ?? null,
          createdById: user.id,
        },
      });
      await tx.childService.update({
        where: { id },
        data: {
          branchId: built.branch.id,
          groupId: built.group?.id ?? null,
          coachId: built.coachId,
          tariffId,
        },
      });
      await this.support.attachChildToBranch(
        tx,
        { id: service.childId, organizationId: service.organizationId },
        built.branch.id,
        user.id,
      );
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'service.transferred',
          entityType: 'ChildService',
          entityId: id,
          organizationId: service.organizationId,
          branchId: built.branch.id,
          data: {
            transferDate: dto.transferDate,
            from: {
              branchId: current.branchId,
              groupId: current.groupId,
              coachId: current.coachId,
              tariffId: current.tariffId,
              finalPrice: current.finalPrice.toFixed(2),
            },
            to: {
              branchId: built.branch.id,
              groupId: built.group?.id ?? null,
              coachId: built.coachId,
              tariffId,
              finalPrice: built.price.finalPrice.toFixed(2),
            },
            reason: dto.reason,
          },
          client,
        },
        tx,
      );
    });
    return this.enrollments.get(ctx, id);
  }

  /**
   * Новые условия при переводе (ТЗ 2.1.13): единая серверная проверка для перевода и предпросмотра.
   * Тариф должен быть совместим с группой назначения, дни — выбраны по расписанию группы
   * (число дней = занятий в неделю по тарифу); иначе 400 с понятным сообщением.
   */
  async buildTransferCondition(
    db: Tx | PrismaService,
    service: {
      id: string;
      childId: string;
      organizationId: string;
      saleType: SaleType | null;
      category: string;
    },
    current: Condition,
    targetBranchId: string,
    dto: Pick<
      TransferDto,
      'groupId' | 'coachId' | 'tariffId' | 'slotIds' | 'childTimes' | 'transferDate'
    >,
  ) {
    const tariffId = dto.tariffId ?? current.tariffId;
    const samePlace =
      targetBranchId === current.branchId && (dto.groupId ?? null) === current.groupId;
    if (samePlace && (dto.coachId ?? current.coachId) === current.coachId)
      throw AppException.badRequest('Выберите другую группу, тренера или филиал');

    const built = await this.builder.build(db, {
      child: { id: service.childId, organizationId: service.organizationId },
      branchId: targetBranchId,
      groupId: dto.groupId ?? null,
      coachId: dto.coachId ?? null,
      tariffId,
      slotIds: dto.slotIds,
      childTimes: dto.childTimes,
      payment: {
        type: current.paymentType,
        surchargeOptionId: current.surchargeOptionId,
        carried: true,
      },
      validFrom: dto.transferDate,
      priceDate: dto.transferDate,
      durationMonths: current.durationMonths,
      discount: { type: current.discountType },
      saleType: service.saleType,
      serviceId: service.id,
      // Тот же тариф в том же филиале — цена не меняется; иначе — цена на дату перевода.
      keepPrice:
        tariffId === current.tariffId && targetBranchId === current.branchId
          ? {
              priceVersionId: current.priceVersionId,
              basePrice: current.basePrice,
              surchargeAmount: current.surchargeAmount,
            }
          : null,
      // ТЗ 2.1.13: действующая скидка переносится автоматически.
      carriedDiscount: this.carried(current),
      canGrantSpecial: true,
    });
    if (built.tariff.category !== service.category)
      throw AppException.badRequest(
        'Категория тарифа при переводе не меняется — оформите новую услугу',
      );
    return { built, tariffId };
  }

  private carried(c: Condition) {
    return {
      type: c.discountType,
      percent: c.discountPercent,
      validUntil: c.discountValidUntil ? dateOnly(c.discountValidUntil) : null,
      relativeChildId: c.discountRelativeChildId,
      reason: c.discountReason,
    };
  }

  /** Закрывает действующую версию днём перед новой датой и создаёт следующую версию. */
  private async replaceCondition(
    tx: Tx,
    current: Condition,
    next: {
      kind: 'TRANSFER' | 'CONDITIONS_CHANGED';
      validFrom: string;
      data: ReturnType<typeof conditionData>;
    },
  ) {
    await tx.childServiceCondition.update({
      where: { id: current.id },
      data: { validTo: parseDateOnly(addDays(next.validFrom, -1)) },
    });
    return tx.childServiceCondition.create({
      data: {
        serviceId: current.serviceId,
        version: current.version + 1,
        kind: next.kind,
        ...next.data,
      },
    });
  }

  // ---------------------------------------------------------------------------
  // Изменение условий (ТЗ 2.1.12): создание → проверка → согласование → выполнение → уведомление
  // ---------------------------------------------------------------------------
  private proposedFrom(dto: ChangeConditionsDto): ChangeConditionsInput {
    return {
      tariffId: dto.tariffId,
      slotIds: dto.slotIds,
      ...(dto.childTimes?.length ? { childTimes: dto.childTimes } : {}),
      durationMonths: dto.durationMonths,
      discount: { ...dto.discount },
      ...(dto.comment ? { comment: dto.comment } : {}),
    };
  }

  private async validateProposal(
    db: Tx | PrismaService,
    ctx: AccessContext,
    serviceId: string,
    proposed: ChangeConditionsInput,
    effectiveFrom: string,
  ) {
    const service = await db.childService.findUniqueOrThrow({ where: { id: serviceId } });
    const current = await this.support.openCondition(db, serviceId);
    if (effectiveFrom < todayIso())
      throw AppException.badRequest('Изменение условий задним числом не допускается');
    if (effectiveFrom < dateOnly(current.validFrom))
      throw AppException.badRequest('Дата вступления раньше начала действующих условий');
    const input = await this.enrollments.changeBuildInput(
      db,
      ctx,
      serviceId,
      proposed,
      effectiveFrom,
    );
    const built = await this.builder.build(db, input);
    if (built.tariff.category !== service.category)
      throw AppException.badRequest('Категория тарифа не меняется — оформите новую услугу');
    return { service, current, built };
  }

  async createChangeRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    dto: ChangeConditionsDto,
    client: ClientInfo,
  ): Promise<ServiceDetail> {
    const scope = await this.support.assertService(ctx, serviceId, PERMISSIONS.SERVICES_CHANGE);
    if (scope.status !== 'ACTIVE') throw AppException.conflict('Услуга завершена');
    this.assertDate(dto.effectiveFrom, 'дата вступления');
    const proposed = this.proposedFrom(dto);
    await this.validateProposal(this.prisma, ctx, serviceId, proposed, dto.effectiveFrom);
    await this.prisma.$transaction(async (tx: Tx) => {
      const open = await tx.serviceChangeRequest.count({
        where: { serviceId, status: { in: [...OPEN_CHANGE_REQUEST_STATUSES] } },
      });
      if (open > 0) throw AppException.conflict('По услуге уже есть незавершённая заявка');
      const request = await tx.serviceChangeRequest.create({
        data: {
          serviceId,
          effectiveFrom: parseDateOnly(dto.effectiveFrom),
          proposed: proposed as unknown as Prisma.InputJsonValue,
          reason: dto.reason,
          createdById: user.id,
          events: {
            create: {
              toStatus: 'CREATED',
              action: 'CREATED',
              comment: dto.reason,
              actorId: user.id,
            },
          },
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'service.change_request.created',
          entityType: 'ChildService',
          entityId: serviceId,
          organizationId: scope.organizationId,
          branchId: scope.branchId,
          data: {
            requestId: request.id,
            effectiveFrom: dto.effectiveFrom,
            proposed,
            reason: dto.reason,
          },
          client,
        },
        tx,
      );
    });
    return this.enrollments.get(ctx, serviceId);
  }

  private async loadRequest(
    ctx: AccessContext,
    serviceId: string,
    requestId: string,
    permission: PermissionCode = PERMISSIONS.SERVICES_CHANGE_APPROVE,
  ) {
    const scope = await this.support.assertService(ctx, serviceId);
    const request = await this.prisma.serviceChangeRequest.findFirst({
      where: { id: requestId, serviceId },
    });
    if (!request) throw AppException.notFound('Заявка не найдена');
    const allowed =
      this.support.canOnService(ctx, permission, scope) ||
      (permission === PERMISSIONS.SERVICES_CHANGE &&
        this.support.canOnService(ctx, PERMISSIONS.SERVICES_CHANGE_APPROVE, scope));
    if (!allowed) throw AppException.forbidden();
    return { scope, request };
  }

  private async transition(
    tx: Tx,
    request: { id: string; status: ChangeRequestStatus },
    to: ChangeRequestStatus,
    action: string,
    comment: string | null,
    userId: string,
    extra: Prisma.ServiceChangeRequestUpdateManyMutationInput = {},
  ) {
    const updated = await tx.serviceChangeRequest.updateMany({
      where: { id: request.id, status: request.status },
      data: { status: to, ...extra },
    });
    if (updated.count !== 1) throw AppException.conflict('Заявка изменилась. Обновите карточку.');
    await tx.serviceChangeRequestEvent.create({
      data: {
        requestId: request.id,
        fromStatus: request.status,
        toStatus: to,
        action,
        comment,
        actorId: userId,
      },
    });
  }

  private async auditRequest(
    tx: Tx,
    user: RequestUser,
    scope: { id: string; organizationId: string; branchId: string },
    action: string,
    data: Record<string, unknown>,
    client: ClientInfo,
  ) {
    await this.audit.record(
      {
        actorUserId: user.id,
        action: `service.change_request.${action}`,
        entityType: 'ChildService',
        entityId: scope.id,
        organizationId: scope.organizationId,
        branchId: scope.branchId,
        data,
        client,
      },
      tx,
    );
  }

  /** Проверка документов и условий: сервер повторно проверяет предложенные условия. */
  async checkRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    dto: RequestActionDto,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(ctx, serviceId, requestId);
    if (request.status !== 'CREATED') throw AppException.conflict('Заявка не ожидает проверки');
    await this.validateProposal(
      this.prisma,
      ctx,
      serviceId,
      proposedOf(request.proposed),
      dateOnly(request.effectiveFrom),
    );
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.transition(tx, request, 'CHECKED', 'CHECKED', dto.comment ?? null, user.id);
      await this.auditRequest(
        tx,
        user,
        scope,
        'checked',
        { requestId, comment: dto.comment ?? null },
        client,
      );
    });
    return this.enrollments.get(ctx, serviceId);
  }

  async approveRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    dto: RequestActionDto,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(ctx, serviceId, requestId);
    if (request.status !== 'CHECKED') throw AppException.conflict('Заявка ещё не проверена');
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.transition(tx, request, 'APPROVED', 'APPROVED', dto.comment ?? null, user.id);
      await this.auditRequest(
        tx,
        user,
        scope,
        'approved',
        { requestId, comment: dto.comment ?? null },
        client,
      );
    });
    return this.enrollments.get(ctx, serviceId);
  }

  /** Выполнение: прежние условия закрываются датой, создаётся новая версия (без пересоздания услуги). */
  async executeRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    dto: RequestActionDto,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(ctx, serviceId, requestId);
    if (request.status !== 'APPROVED') throw AppException.conflict('Заявка не согласована');
    const effectiveFrom = dateOnly(request.effectiveFrom);
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.support.lockChild(tx, scope.childId);
      const proposed = proposedOf(request.proposed);
      const { current, built } = await this.validateProposal(
        tx,
        ctx,
        serviceId,
        proposed,
        effectiveFrom,
      );
      const next = await this.replaceCondition(tx, current, {
        kind: 'CONDITIONS_CHANGED',
        validFrom: effectiveFrom,
        data: conditionData(built, {
          durationMonths: proposed.durationMonths,
          validFrom: effectiveFrom,
          reason: request.reason,
          userId: user.id,
        }),
      });
      await tx.childService.update({
        where: { id: serviceId },
        data: {
          tariffId: built.tariff.id,
          plannedEndDate: parseDateOnly(plannedEndDate(effectiveFrom, proposed.durationMonths)),
          ...(proposed.comment ? { comment: proposed.comment } : {}),
        },
      });
      await this.transition(tx, request, 'EXECUTED', 'EXECUTED', dto.comment ?? null, user.id, {
        resultConditionId: next.id,
      });
      // Последний этап ТЗ 2.1.12 — уведомление родителя. Канал не подключён: событие
      // сохраняется со статусом «ожидает канал» и не выдаётся за доставленное (Q-M3).
      const parents = await tx.childParentRelation.findMany({
        where: { childId: scope.childId },
        select: { parentId: true },
      });
      await this.notifications.notifyParents(
        parents.map((p) => p.parentId),
        {
          organizationId: scope.organizationId,
          kind: 'service.conditions_changed',
          title: 'Изменены условия услуги',
          body: `Новые условия действуют с ${effectiveFrom.split('-').reverse().join('.')}.`,
          entityType: 'ServiceChangeRequest',
          entityId: requestId,
          childId: scope.childId,
          dedupeKey: `service-change:${requestId}:executed`,
        },
        tx,
      );
      await this.auditRequest(
        tx,
        user,
        scope,
        'executed',
        {
          requestId,
          effectiveFrom,
          from: {
            conditionId: current.id,
            tariffId: current.tariffId,
            finalPrice: current.finalPrice.toFixed(2),
            discountType: current.discountType,
          },
          to: {
            conditionId: next.id,
            tariffId: built.tariff.id,
            finalPrice: built.price.finalPrice.toFixed(2),
            discountType: built.discount.type,
          },
        },
        client,
      );
    });
    return this.enrollments.get(ctx, serviceId);
  }

  async rejectRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    comment: string,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(ctx, serviceId, requestId);
    if (!OPEN_CHANGE_REQUEST_STATUSES.includes(request.status))
      throw AppException.conflict('Заявка уже закрыта');
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.transition(tx, request, 'REJECTED', 'REJECTED', comment, user.id);
      await this.auditRequest(tx, user, scope, 'rejected', { requestId, comment }, client);
    });
    return this.enrollments.get(ctx, serviceId);
  }

  async cancelRequest(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    dto: RequestActionDto,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(
      ctx,
      serviceId,
      requestId,
      PERMISSIONS.SERVICES_CHANGE,
    );
    if (!OPEN_CHANGE_REQUEST_STATUSES.includes(request.status))
      throw AppException.conflict('Заявка уже закрыта');
    await this.prisma.$transaction(async (tx: Tx) => {
      await this.transition(tx, request, 'CANCELLED', 'CANCELLED', dto.comment ?? null, user.id);
      await this.auditRequest(tx, user, scope, 'cancelled', { requestId }, client);
    });
    return this.enrollments.get(ctx, serviceId);
  }

  /**
   * Уведомление родителя (последний этап ТЗ 2.1.12). Каналы рассылки не определены (Q-B9),
   * поэтому фиксируется факт уведомления сотрудником с комментарием (как и чем уведомлён).
   */
  async markParentNotified(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    requestId: string,
    dto: RequestActionDto,
    client: ClientInfo,
  ) {
    const { scope, request } = await this.loadRequest(
      ctx,
      serviceId,
      requestId,
      PERMISSIONS.SERVICES_CHANGE,
    );
    if (request.status !== 'EXECUTED')
      throw AppException.conflict('Уведомление возможно после выполнения');
    if (request.parentNotifiedAt) throw AppException.conflict('Уведомление уже отмечено');
    await this.prisma.$transaction(async (tx: Tx) => {
      const updated = await tx.serviceChangeRequest.updateMany({
        where: { id: requestId, parentNotifiedAt: null },
        data: { parentNotifiedAt: new Date() },
      });
      if (updated.count !== 1) throw AppException.conflict('Уведомление уже отмечено');
      await tx.serviceChangeRequestEvent.create({
        data: {
          requestId,
          fromStatus: 'EXECUTED',
          toStatus: 'EXECUTED',
          action: 'PARENT_NOTIFIED',
          comment: dto.comment ?? null,
          actorId: user.id,
        },
      });
      await this.auditRequest(
        tx,
        user,
        scope,
        'parent_notified',
        { requestId, comment: dto.comment ?? null },
        client,
      );
    });
    return this.enrollments.get(ctx, serviceId);
  }
}
