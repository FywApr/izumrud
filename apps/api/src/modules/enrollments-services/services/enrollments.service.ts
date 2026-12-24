import { myCoachIds, myServiceWhere } from '../../tasks/accounting-scope.js';
import { Injectable } from '@nestjs/common';
import {
  ENROLLABLE_CATEGORIES,
  PERMISSIONS,
  VOUCHER_CATEGORIES,
  type CalendarMismatchItem,
  type ChangeRequestView,
  type ChildServicesView,
  type CreateEnrollmentResult,
  type SalePaymentResult,
  type EnrollmentOptions,
  type OpenTrialRef,
  type ServiceListItem,
  type ServiceRegistryPage,
  type ServiceTransferRegistryPage,
  type QuoteResult,
  type ServiceDetail,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../../common/http/request-context.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { AuditService } from '../../audit/audit.service.js';
import { ChildrenAccessPolicy } from '../../children-parents/shared/access.policy.js';
import {
  dateOnly,
  fullName,
  normalizeSearch,
  parseDateOnly,
  todayIso,
} from '../../children-parents/shared/normalize.js';
import { GROUP_INCLUDE, toGroupView } from '../../groups-halls/groups-catalog.service.js';
import {
  RuleViolation,
  groupTariffAvailability,
  isMonthEnd,
  monthEnd,
  requiresGroup,
  selectPriceVersion,
  tariffAvailableInBranch,
  transferSplit,
  validateSelectedSlots,
  versionsForCoachCategory,
} from '../domain/enrollment-rules.js';
import {
  TARIFF_INCLUDE,
  toPriceCandidates,
  toSurchargeOptionView,
  toTariffListItem,
} from '../tariffs/tariffs.service.js';
import {
  ConditionBuilder,
  conditionData,
  toQuote,
  type BuildInput,
  type BuiltCondition,
  type Db,
} from './condition-builder.js';
import {
  CONDITION_INCLUDE,
  SERVICE_LIST_INCLUDE,
  SERVICE_LIST_INCLUDE_ANY,
  ServiceSupport,
  buildServiceSegments,
  proposedOf,
  toConditionView,
  toServiceListItem,
} from './service-support.js';
import { DiscountBasesService } from '../discounts/discount-bases.service.js';
import { ExpulsionsService } from './expulsions.service.js';
import { NOT_PAID_RESULT, SalePaymentRegistry } from './sale-payment.registry.js';
import type {
  CreateEnrollmentDto,
  OptionsQueryDto,
  QuoteDto,
  ServiceRegistryQueryDto,
  ServiceTransfersQueryDto,
} from './services.dto.js';

type Tx = Prisma.TransactionClient;

/**
 * Оформление абонемента и просмотр услуг (ТЗ 2.1.7, 2.1.8, 2.1.10, 2.1.11).
 * Все расчёты и проверки — на сервере; клиент получает предварительный расчёт через /quote.
 */
@Injectable()
export class EnrollmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly policy: ChildrenAccessPolicy,
    private readonly builder: ConditionBuilder,
    private readonly support: ServiceSupport,
    private readonly expulsions: ExpulsionsService,
    private readonly salePayments: SalePaymentRegistry,
    private readonly discountBases: DiscountBasesService,
  ) {}

  // ---------------------------------------------------------------------------
  // Каскад «Филиал → Тренер → Группа → Тариф» (ТЗ 2.1.7)
  // ---------------------------------------------------------------------------
  async options(ctx: AccessContext, query: OptionsQueryDto): Promise<EnrollmentOptions> {
    const branch = await this.prisma.branch.findUnique({
      where: { id: query.branchId },
      select: { id: true, organizationId: true, city: true, status: true },
    });
    const allowed =
      branch &&
      [
        PERMISSIONS.SERVICES_ENROLL,
        PERMISSIONS.SERVICES_TRANSFER,
        PERMISSIONS.SERVICES_CHANGE,
      ].some((p) =>
        ctx.canAccess(p, { organizationId: branch.organizationId, branchId: branch.id }),
      );
    if (!branch || !allowed) throw AppException.forbidden('Нет прав на оформление в этом филиале');

    const coaches = await this.prisma.coach.findMany({
      where: { status: 'ACTIVE', branches: { some: { branchId: branch.id } } },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true },
    });
    const groups = await this.prisma.group.findMany({
      where: {
        branchId: branch.id,
        status: 'ACTIVE',
        ...(query.coachId ? { coachId: query.coachId } : {}),
      },
      orderBy: { name: 'asc' },
      include: GROUP_INCLUDE,
    });
    const selectedGroup = query.groupId ? groups.find((g) => g.id === query.groupId) : undefined;
    const tariffs = await this.prisma.tariff.findMany({
      where: { status: 'ACTIVE', category: { in: [...ENROLLABLE_CATEGORIES] } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      include: TARIFF_INCLUDE,
    });
    const today = todayIso();
    // ТЗ 2.2.3: для тарифа с ценой по категории тренера цена проверяется по категории тренера.
    const knownCoachId = selectedGroup?.coachId ?? query.coachId ?? null;
    const knownCoach = knownCoachId
      ? await this.prisma.coach.findUnique({
          where: { id: knownCoachId },
          select: { categoryId: true },
        })
      : null;
    const priceReason = (t: (typeof tariffs)[number]): string | null => {
      if (t.priceByCoachCategory && !knownCoach) return null; // проверится после выбора тренера
      try {
        const versions = versionsForCoachCategory(
          toPriceCandidates(t),
          t.priceByCoachCategory,
          knownCoach?.categoryId ?? null,
        );
        return selectPriceVersion(versions, branch, today)
          ? null
          : t.priceByCoachCategory
            ? 'Нет цены для категории выбранного тренера'
            : 'Нет цены на сегодня для этого филиала';
      } catch (error) {
        return error instanceof RuleViolation ? error.message : 'Цена недоступна';
      }
    };
    return {
      coaches,
      groups: groups.map(toGroupView),
      tariffs: tariffs
        .filter((t) =>
          tariffAvailableInBranch(
            {
              territory: t.territory,
              territoryCity: t.territoryCity,
              branchIds: t.branches.map((b) => b.branch.id),
            },
            branch,
          ),
        )
        .map((t) => {
          let reason: string | null = priceReason(t);
          if (reason) {
            // цена недоступна — причина уже определена
          } else if (selectedGroup) {
            reason = groupTariffAvailability(t, selectedGroup);
            // Замечания 1.3: порядок «филиал → тренер → группа → дни → тариф» — при выбранных днях
            // подходят только тарифы с таким числом занятий в неделю и длительностью ≤ занятия.
            if (!reason && query.slotIds !== undefined && requiresGroup(t.category)) {
              try {
                validateSelectedSlots(t, selectedGroup.slots, query.slotIds);
              } catch (error) {
                reason = error instanceof RuleViolation ? error.message : 'Дни недопустимы';
              }
            }
          } else if (requiresGroup(t.category)) reason = 'Выберите группу';
          return {
            ...toTariffListItem(t, today),
            compatible: reason === null,
            incompatibilityReason: reason,
          };
        }),
      surchargeOptions: (
        await this.prisma.voucherSurchargeOption.findMany({
          where: { status: 'ACTIVE' },
          orderBy: { amount: 'asc' },
        })
      ).map(toSurchargeOptionView),
    };
  }

  // ---------------------------------------------------------------------------
  // Предварительный расчёт и оформление
  // ---------------------------------------------------------------------------
  private async enrollContext(ctx: AccessContext, childId: string, branchId: string) {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_READ);
    await this.policy.resolveBranch(ctx, branchId, PERMISSIONS.SERVICES_ENROLL);
    return child;
  }

  private buildInput(
    ctx: AccessContext,
    child: { id: string; organizationId: string },
    dto: QuoteDto,
    branchScope: { organizationId: string; branchId: string },
  ): BuildInput {
    return {
      child,
      branchId: dto.branchId,
      groupId: dto.groupId ?? null,
      coachId: dto.coachId ?? null,
      tariffId: dto.tariffId,
      slotIds: dto.slotIds,
      validFrom: dto.startDate,
      // ТЗ 2.1.7: цена тарифа фиксируется на дату оформления.
      priceDate: todayIso(),
      durationMonths: dto.durationMonths,
      discount: dto.discount,
      childTimes: dto.childTimes,
      payment: dto.paymentType
        ? { type: dto.paymentType, surchargeOptionId: dto.surchargeOptionId ?? null }
        : dto.surchargeOptionId
          ? { type: 'REGULAR', surchargeOptionId: dto.surchargeOptionId }
          : undefined,
      canGrantSpecial: ctx.canAccess(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL, branchScope),
    };
  }

  async quote(ctx: AccessContext, dto: QuoteDto): Promise<QuoteResult> {
    const child = await this.enrollContext(ctx, dto.childId, dto.branchId);
    const built = await this.builder.build(
      this.prisma,
      this.buildInput(ctx, child, dto, {
        organizationId: child.organizationId,
        branchId: dto.branchId,
      }),
    );
    const quote = toQuote(built);
    quote.iin = await this.iinState(this.prisma, child.id, built);
    quote.openTrials = await this.openTrials(ctx, child.id);
    const trialNote = await this.trialStartWarning(this.prisma, child.id, dto.startDate);
    if (trialNote) quote.notes.push(trialNote);
    // С1–С4: предложения скидок. Ваучерные оплаты скидок не допускают — предложений нет.
    const discountsAllowed =
      built.paymentType === 'REGULAR' && !VOUCHER_CATEGORIES.includes(built.tariff.category);
    const suggestions = discountsAllowed
      ? await this.discountBases.suggest(ctx, child, {
          startDate: dto.startDate,
          canGrantSpecial: ctx.canAccess(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL, {
            organizationId: child.organizationId,
            branchId: dto.branchId,
          }),
        })
      : { suggested: [], unavailable: [] };
    quote.suggestedDiscounts = suggestions.suggested;
    quote.unavailableDiscounts = suggestions.unavailable;
    return quote;
  }

  /**
   * К2 (Доработки 17.12.2026): ИИН обязателен при НОВОМ оформлении абонемента и ваучерной услуги.
   * Продление (saleType RENEWAL) и разовая услуга обычной оплаты не блокируются — действующие
   * клиенты без ИИН продолжают обслуживаться (Q-FB17-06).
   */
  private async iinState(db: Db, childId: string, built: BuiltCondition) {
    const row = await db.child.findUniqueOrThrow({
      where: { id: childId },
      select: { iinHash: true },
    });
    const voucher =
      built.paymentType !== 'REGULAR' || VOUCHER_CATEGORIES.includes(built.tariff.category);
    const required =
      built.sale.saleType !== 'RENEWAL' && (built.tariff.category !== 'SINGLE' || voucher);
    return { required, present: row.iinHash !== null };
  }

  /** Открытые записи на пробное: форма оформления предлагает их отменить (К3), сама ничего не закрывает. */
  private async openTrials(ctx: AccessContext, childId: string): Promise<OpenTrialRef[]> {
    const rows = await this.prisma.trialBooking.findMany({
      where: { childId, status: 'BOOKED', lesson: { status: 'SCHEDULED' } },
      orderBy: { lesson: { startsAt: 'asc' } },
      select: {
        id: true,
        organizationId: true,
        branchId: true,
        lesson: { select: { date: true, startsAt: true } },
        group: { select: { id: true, name: true } },
        coach: { select: { id: true, fullName: true } },
        branch: { select: { id: true, name: true } },
      },
    });
    return rows
      .filter((r) =>
        ctx.canAccess(PERMISSIONS.TRIALS_READ, {
          organizationId: r.organizationId,
          branchId: r.branchId,
        }),
      )
      .map((r) => ({
        bookingId: r.id,
        date: dateOnly(r.lesson.date),
        startsAt: r.lesson.startsAt.toISOString(),
        group: r.group,
        coach: r.coach,
        branch: r.branch,
      }));
  }

  /**
   * Замечания 1.5: «Абонемент начинается со следующего занятия после пробного». Предупреждение,
   * если дата начала не позже даты занятия по записи на пробное (не отменённой).
   */
  private async trialStartWarning(db: Db, childId: string, startDate: string) {
    const booking = await db.trialBooking.findFirst({
      where: { childId, status: { not: 'CANCELLED' } },
      orderBy: { lesson: { date: 'desc' } },
      select: { lesson: { select: { date: true } } },
    });
    if (!booking) return null;
    const lessonDate = dateOnly(booking.lesson.date);
    return startDate <= lessonDate
      ? `Абонемент начинается со следующего занятия после пробного (пробное ${lessonDate.split('-').reverse().join('.')}): дата начала должна быть позже.`
      : null;
  }

  async create(
    ctx: AccessContext,
    user: RequestUser,
    dto: CreateEnrollmentDto,
    client: ClientInfo,
  ): Promise<CreateEnrollmentResult> {
    const child = await this.enrollContext(ctx, dto.childId, dto.branchId);
    const input = this.buildInput(ctx, child, dto, {
      organizationId: child.organizationId,
      branchId: dto.branchId,
    });
    const requestKey = dto.requestKey ?? null;
    // А1: блок оплаты проверяется до сохранения услуги — ошибка ввода (сумма, способ, номер чека)
    // не должна оставлять половину действия. Сбой самой оплаты потом услугу не откатывает.
    if (dto.payment) {
      const handler = this.salePayments.handler;
      if (!handler)
        throw AppException.conflict(
          'Финансовый модуль не подключён — оплата при оформлении недоступна',
        );
      await handler.preflight(ctx, {
        childId: child.id,
        branchId: dto.branchId,
        payment: dto.payment,
      });
    }
    if (requestKey) {
      const prior = await this.prisma.childService.findUnique({
        where: { childId_requestKey: { childId: child.id, requestKey } },
        select: { id: true },
      });
      if (prior) return this.finishEnrollment(ctx, user, prior.id, true, dto, client);
    }

    let created: { id: string; duplicate: boolean };
    try {
      created = await this.createInTransaction(user, dto, client, child, input, requestKey);
    } catch (error) {
      // Гонка двух одинаковых отправок: второй получает уникальный индекс (child_id, request_key).
      if (
        requestKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const prior = await this.prisma.childService.findUnique({
          where: { childId_requestKey: { childId: child.id, requestKey } },
          select: { id: true },
        });
        if (prior) return this.finishEnrollment(ctx, user, prior.id, true, dto, client);
      }
      throw error;
    }
    return this.finishEnrollment(ctx, user, created.id, created.duplicate, dto, client);
  }

  /** А1: после сохранения услуги — оплата (если блок передан) и итоговое представление услуги. */
  private async finishEnrollment(
    ctx: AccessContext,
    user: RequestUser,
    serviceId: string,
    duplicate: boolean,
    dto: CreateEnrollmentDto,
    client: ClientInfo,
  ): Promise<CreateEnrollmentResult> {
    const handler = this.salePayments.handler;
    let paymentResult: SalePaymentResult = NOT_PAID_RESULT;
    if (handler && dto.payment)
      paymentResult = await handler.payForService(
        ctx,
        user,
        { serviceId, payment: dto.payment },
        client,
      );
    else if (handler && duplicate) paymentResult = await handler.existingResult(ctx, { serviceId });
    const detail = await this.get(ctx, serviceId);
    return { ...detail, duplicate, paymentResult };
  }

  private async createInTransaction(
    user: RequestUser,
    dto: CreateEnrollmentDto,
    client: ClientInfo,
    child: Awaited<ReturnType<EnrollmentsService['enrollContext']>>,
    input: BuildInput,
    requestKey: string | null,
  ): Promise<{ id: string; duplicate: boolean }> {
    return this.prisma.$transaction(async (tx: Tx) => {
      // Сериализация по ребёнку: классификация продажи и статус считаются без гонок.
      await this.support.lockChild(tx, child.id);
      if (requestKey) {
        const prior = await tx.childService.findUnique({
          where: { childId_requestKey: { childId: child.id, requestKey } },
          select: { id: true },
        });
        if (prior) return { id: prior.id, duplicate: true };
      }
      const built = await this.builder.build(tx, input);
      const iin = await this.iinState(tx, child.id, built);
      if (iin.required && !iin.present)
        throw AppException.validation([
          {
            field: 'iin',
            messages: [
              'Укажите ИИН ребёнка: для оформления абонемента или ваучера он обязателен (карточка ребёнка → «Изменить»)',
            ],
          },
        ]);
      const voucher =
        built.paymentType !== 'REGULAR' || VOUCHER_CATEGORIES.includes(built.tariff.category);
      if (voucher && !dto.voucherApplicationNumber)
        throw AppException.badRequest('Для ваучера укажите номер заявки');
      if (!voucher && dto.voucherApplicationNumber)
        throw AppException.badRequest('Номер заявки указывается только для ваучерной оплаты');
      if (built.group) {
        const duplicate = await tx.childService.count({
          where: { childId: child.id, groupId: built.group.id, status: 'ACTIVE' },
        });
        if (duplicate > 0)
          throw AppException.conflict('У ребёнка уже есть действующая услуга в этой группе');
      }

      await this.support.attachChildToBranch(tx, child, built.branch.id, user.id);
      const service = await tx.childService.create({
        data: {
          organizationId: child.organizationId,
          childId: child.id,
          branchId: built.branch.id,
          groupId: built.group?.id ?? null,
          coachId: built.coachId,
          tariffId: built.tariff.id,
          category: built.tariff.category,
          startDate: parseDateOnly(dto.startDate),
          plannedEndDate: parseDateOnly(built.plannedEndDate),
          saleType: built.sale.saleType,
          voucherApplicationNumber: dto.voucherApplicationNumber ?? null,
          paymentType: built.paymentType,
          comment: dto.comment ?? null,
          requestKey,
          createdById: user.id,
          conditions: {
            create: {
              version: 1,
              kind: 'CREATED',
              ...conditionData(built, {
                durationMonths: dto.durationMonths,
                validFrom: dto.startDate,
                reason: null,
                userId: user.id,
              }),
            },
          },
        },
      });
      if (built.sale.saleType) {
        // Атрибуция продажи для будущих отчётов и мотивации (ТЗ 2.1.10).
        await tx.serviceSale.create({
          data: {
            serviceId: service.id,
            childId: child.id,
            saleType: built.sale.saleType,
            soldById: user.id,
            previousServiceId: built.sale.previousServiceId,
            gapReferenceDate: built.sale.gapReferenceDate
              ? parseDateOnly(built.sale.gapReferenceDate)
              : null,
            attribution: built.sale.attribution ?? 'SALES',
            finalPrice: built.price.finalPrice,
            // ТЗ 2.1.10 / 2.3.14: продление и возврат — снимок ответственного администратора
            // филиала на дату продажи; последующая смена администратора продажу не меняет.
            branchId: built.branch.id,
            ...(built.responsible &&
            (built.sale.saleType === 'RENEWAL' || built.sale.saleType === 'RETURNING_CLIENT')
              ? {
                  responsibleAdminId: built.responsible.userId,
                  responsibleAssignmentId: built.responsible.assignmentId,
                }
              : {}),
          },
        });
      }
      // ТЗ 2.1.9: «Холодная база»/«Отчислен»/«Архив» (и «Пробное» после решения) → «Действующий».
      await this.support.setChildStatus(tx, {
        child,
        to: 'ACTIVE',
        reason: 'Оформлен абонемент',
        user,
        client,
        branchId: built.branch.id,
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'service.enrolled',
          entityType: 'ChildService',
          entityId: service.id,
          organizationId: child.organizationId,
          branchId: built.branch.id,
          data: {
            childId: child.id,
            tariffId: built.tariff.id,
            groupId: built.group?.id ?? null,
            coachId: built.coachId,
            startDate: dto.startDate,
            saleType: built.sale.saleType,
            responsibleAdminId:
              built.sale.saleType === 'RENEWAL' || built.sale.saleType === 'RETURNING_CLIENT'
                ? (built.responsible?.userId ?? null)
                : null,
            finalPrice: built.price.finalPrice.toFixed(2),
            discountType: built.discount.type,
            discountPercent: built.discount.percent.toFixed(2),
            discountValidUntil: built.discount.validUntil,
            discountRelativeChildId: built.discount.relativeChildId,
            discountBasisId: dto.discount.basisId ?? null,
            paymentType: built.paymentType,
            surchargeOptionId: built.surchargeOption?.id ?? null,
            plannedEndDate: built.plannedEndDate,
          },
          client,
        },
        tx,
      );
      return { id: service.id, duplicate: false };
    });
  }

  // ---------------------------------------------------------------------------
  // Просмотр
  // ---------------------------------------------------------------------------
  /** Услуги ребёнка в области services.read (ТЗ 2.1.8: действующие и завершённые). */
  async listForChild(ctx: AccessContext, childId: string): Promise<ChildServicesView> {
    const child = await this.policy.assertChild(ctx, childId, PERMISSIONS.CHILDREN_READ);
    const scope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    const where: Prisma.ChildServiceWhereInput = { childId };
    if (scope.kind === 'scoped')
      where.OR = [
        { organizationId: { in: scope.organizationIds } },
        { branchId: { in: scope.branchIds } },
      ];
    const [active, ended, expulsions] = await Promise.all([
      this.prisma.childService.findMany({
        where: { ...where, status: 'ACTIVE' },
        orderBy: { startDate: 'desc' },
        include: SERVICE_LIST_INCLUDE,
      }),
      this.prisma.childService.findMany({
        where: { ...where, status: 'ENDED' },
        orderBy: { endedOn: 'desc' },
        include: SERVICE_LIST_INCLUDE_ANY,
      }),
      this.expulsions.listForChild(ctx, childId),
    ]);
    // ПР2 (ADR-086): у услуг с переводами прежние периоды — отдельные строки «завершённых».
    const transferred = [...active, ...ended].map((r) => r.id);
    const [transfers, conditions] = transferred.length
      ? await Promise.all([
          this.prisma.serviceTransfer.findMany({
            where: { serviceId: { in: transferred } },
            select: { id: true, serviceId: true, toConditionId: true },
          }),
          this.prisma.childServiceCondition.findMany({
            where: { serviceId: { in: transferred }, service: { transfers: { some: {} } } },
            orderBy: { version: 'asc' },
            include: CONDITION_INCLUDE,
          }),
        ])
      : [[], []];
    const closedSegments: ServiceListItem[] = [];
    const present = (row: (typeof active)[number]): ServiceListItem => {
      const item = toServiceListItem(row);
      const segments = buildServiceSegments(
        row,
        conditions.filter((c) => c.serviceId === row.id),
        transfers.filter((t) => t.serviceId === row.id),
      );
      if (!segments) return item;
      closedSegments.push(...segments.closed);
      return { ...item, segment: segments.current };
    };
    const activeItems = active.map(present);
    const endedItems = ended.map(present);
    const endedAll = [...endedItems, ...closedSegments].sort(
      (a, b) =>
        (b.endedOn ?? '').localeCompare(a.endedOn ?? '') || b.startDate.localeCompare(a.startDate),
    );
    const states = await this.paymentStates(ctx, [...activeItems.map((i) => i.id)]);
    return {
      active: activeItems.map((i) => ({ ...i, ...states.get(i.id) })),
      ended: endedAll,
      expulsions,
      abilities: {
        enroll: ctx.has(PERMISSIONS.SERVICES_ENROLL),
        expel: this.policy.canAccessChild(ctx, PERMISSIONS.SERVICES_EXPEL, child),
      },
    };
  }

  /**
   * «Без оплаты» (ADR-087): вычисляется модулем «Финансы» из журнала; без права `finance.read`
   * или без подключённого модуля поля не заполняются.
   */
  private async paymentStates(ctx: AccessContext, ids: readonly string[]) {
    const handler = this.salePayments.handler;
    if (!handler || ids.length === 0 || !ctx.has(PERMISSIONS.FINANCE_READ))
      return new Map<
        string,
        { unpaid?: boolean; payableAmount?: string | null; awaitingStatus?: null }
      >();
    return handler.serviceStates(ctx, ids);
  }

  /**
   * Реестр выданных абонементов (Р3). Область — `services.read` и `children.read` (имя ребёнка не
   * раскрывается вне области карточек); фильтры по филиалу, группе, тренеру, типу оплаты, месяцу
   * окончания; пагинация.
   */
  async registry(ctx: AccessContext, q: ServiceRegistryQueryDto): Promise<ServiceRegistryPage> {
    const scope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    const childScope = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_READ);
    if (scope.kind === 'none' || !childScope) throw AppException.forbidden();
    const and: Prisma.ChildServiceWhereInput[] = [{ child: childScope }];
    if (scope.kind === 'scoped')
      and.push({
        OR: [
          ...(scope.organizationIds.length
            ? [{ organizationId: { in: scope.organizationIds } }]
            : []),
          ...(scope.branchIds.length ? [{ branchId: { in: scope.branchIds } }] : []),
        ],
      });
    const status = q.status ?? 'ACTIVE';
    if (status !== 'ALL') and.push({ status });
    if (q.branchId) and.push({ branchId: q.branchId });
    if (q.groupId) and.push({ groupId: q.groupId });
    if (q.coachId) and.push({ coachId: q.coachId });
    // У1: только сужение по закреплениям отдела учёта (область прав применена выше).
    if (q.mine) and.push(myServiceWhere(await myCoachIds(this.prisma, ctx.userId)));
    if (q.paymentType) and.push({ paymentType: q.paymentType });
    const month = q.endingMonth ?? (q.endingThisMonth ? todayIso().slice(0, 7) : null);
    if (month) {
      and.push({
        plannedEndDate: {
          gte: parseDateOnly(`${month}-01`),
          lte: parseDateOnly(monthEnd(`${month}-01`)),
        },
      });
    }
    if (q.search) {
      const tokens = normalizeSearch(q.search).split(' ').filter(Boolean).slice(0, 5);
      for (const token of tokens)
        and.push({
          child: {
            OR: [{ searchName: { contains: token } }, { code: { contains: token.toUpperCase() } }],
          },
        });
    }
    const where: Prisma.ChildServiceWhereInput = { AND: and };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.childService.count({ where }),
      this.prisma.childService.findMany({
        where,
        orderBy: [{ plannedEndDate: 'asc' }, { startDate: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          child: {
            select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
          },
          tariff: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          group: { select: { id: true, name: true } },
          coach: { select: { id: true, fullName: true } },
          conditions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { finalPrice: true, parentAmount: true, voucherFundingAmount: true },
          },
        },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        serviceId: r.id,
        status: r.status,
        child: { id: r.child.id, fullName: fullName(r.child), code: r.child.code },
        branch: r.branch,
        group: r.group,
        coach: r.coach,
        tariff: r.tariff,
        category: r.category,
        paymentType: r.paymentType,
        saleType: r.saleType,
        startDate: dateOnly(r.startDate),
        plannedEndDate: r.plannedEndDate ? dateOnly(r.plannedEndDate) : null,
        endedOn: r.endedOn ? dateOnly(r.endedOn) : null,
        finalPrice: r.conditions[0]?.finalPrice.toFixed(2) ?? null,
        parentAmount: r.conditions[0]?.parentAmount.toFixed(2) ?? null,
        voucherFundingAmount: r.conditions[0]?.voucherFundingAmount.toFixed(2) ?? null,
      })),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  /**
   * Реестр переводов между группами (У1). Область — как у реестра абонементов (`services.read` и
   * `children.read`); `mine` только сужает выборку до переводов моих тренеров (закрепления отдела учёта).
   */
  async transfersRegistry(
    ctx: AccessContext,
    q: ServiceTransfersQueryDto,
  ): Promise<ServiceTransferRegistryPage> {
    const scope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    const childScope = this.policy.childScopeWhere(ctx, PERMISSIONS.CHILDREN_READ);
    if (scope.kind === 'none' || !childScope) throw AppException.forbidden();
    const serviceAnd: Prisma.ChildServiceWhereInput[] = [{ child: childScope }];
    if (scope.kind === 'scoped')
      serviceAnd.push({
        OR: [
          ...(scope.organizationIds.length
            ? [{ organizationId: { in: scope.organizationIds } }]
            : []),
          ...(scope.branchIds.length ? [{ branchId: { in: scope.branchIds } }] : []),
        ],
      });
    const and: Prisma.ServiceTransferWhereInput[] = [{ service: { AND: serviceAnd } }];
    if (q.branchId) and.push({ OR: [{ fromBranchId: q.branchId }, { toBranchId: q.branchId }] });
    if (q.from) and.push({ transferDate: { gte: parseDateOnly(q.from) } });
    if (q.to) and.push({ transferDate: { lte: parseDateOnly(q.to) } });
    if (q.mine) {
      const coachIds = await myCoachIds(this.prisma, ctx.userId);
      and.push({
        OR: [
          { fromCoachId: { in: coachIds } },
          { toCoachId: { in: coachIds } },
          { service: myServiceWhere(coachIds) },
        ],
      });
    }
    const where: Prisma.ServiceTransferWhereInput = { AND: and };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.serviceTransfer.count({ where }),
      this.prisma.serviceTransfer.findMany({
        where,
        orderBy: [{ transferDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          service: {
            select: {
              paymentType: true,
              child: {
                select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
              },
            },
          },
        },
      }),
    ]);
    // Названия справочников — одним запросом на страницу.
    const ids = (f: (r: (typeof rows)[number]) => (string | null)[]) => [
      ...new Set(rows.flatMap(f).filter((v): v is string => !!v)),
    ];
    const [branches, groups, coaches] = await Promise.all([
      this.prisma.branch.findMany({
        where: { id: { in: ids((r) => [r.fromBranchId, r.toBranchId]) } },
        select: { id: true, name: true },
      }),
      this.prisma.group.findMany({
        where: { id: { in: ids((r) => [r.fromGroupId, r.toGroupId]) } },
        select: { id: true, name: true },
      }),
      this.prisma.coach.findMany({
        where: { id: { in: ids((r) => [r.fromCoachId, r.toCoachId]) } },
        select: { id: true, fullName: true },
      }),
    ]);
    const b = new Map(branches.map((x) => [x.id, x]));
    const g = new Map(groups.map((x) => [x.id, x]));
    const c = new Map(coaches.map((x) => [x.id, x]));
    const side = (branchId: string, groupId: string | null, coachId: string | null) => ({
      branch: b.get(branchId) ?? { id: branchId, name: '' },
      group: groupId ? (g.get(groupId) ?? null) : null,
      coach: coachId ? (c.get(coachId) ?? null) : null,
    });
    return {
      items: rows.map((r) => ({
        transferId: r.id,
        serviceId: r.serviceId,
        transferDate: dateOnly(r.transferDate),
        child: {
          id: r.service.child.id,
          fullName: fullName(r.service.child),
          code: r.service.child.code,
        },
        paymentType: r.service.paymentType,
        from: side(r.fromBranchId, r.fromGroupId, r.fromCoachId),
        to: side(r.toBranchId, r.toGroupId, r.toCoachId),
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
      meta: {
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.ceil(total / q.pageSize),
      },
    };
  }

  /** Вход для расчёта новых условий по заявке (ТЗ 2.1.12): филиал и группа не меняются. */
  async changeBuildInput(
    db: Db,
    ctx: AccessContext,
    serviceId: string,
    proposed: {
      tariffId: string;
      slotIds: string[];
      childTimes?: BuildInput['childTimes'];
      durationMonths: number;
      discount: BuildInput['discount'];
    },
    effectiveFrom: string,
  ): Promise<BuildInput> {
    const service = await db.childService.findUniqueOrThrow({ where: { id: serviceId } });
    const current = await this.support.openCondition(db, serviceId);
    const samePrice = proposed.tariffId === current.tariffId;
    return {
      child: { id: service.childId, organizationId: service.organizationId },
      branchId: current.branchId,
      groupId: current.groupId,
      coachId: current.coachId,
      tariffId: proposed.tariffId,
      slotIds: proposed.slotIds,
      childTimes: proposed.childTimes,
      // Тип оплаты и доплата переносятся из действующих условий (Замечания 1.6).
      payment: {
        type: current.paymentType,
        surchargeOptionId: current.surchargeOptionId,
        carried: true,
      },
      validFrom: effectiveFrom,
      priceDate: effectiveFrom,
      durationMonths: proposed.durationMonths,
      discount: proposed.discount,
      saleType: service.saleType,
      serviceId,
      // ТЗ 2.2.1: тот же тариф — сохраняется зафиксированная цена; новый тариф — цена на дату изменения.
      keepPrice: samePrice
        ? {
            priceVersionId: current.priceVersionId,
            basePrice: current.basePrice,
            surchargeAmount: current.surchargeAmount,
          }
        : null,
      canGrantSpecial: ctx.canAccess(PERMISSIONS.SERVICES_DISCOUNT_SPECIAL, {
        organizationId: service.organizationId,
        branchId: current.branchId,
      }),
      // С3: действующая «Многодетная» при правке условий не пересматривается.
      skipLargeFamilyDocument: current.discountType === 'LARGE_FAMILY',
    };
  }

  async get(ctx: AccessContext, id: string): Promise<ServiceDetail> {
    const scope = await this.support.assertService(ctx, id);
    const row = await this.prisma.childService.findUniqueOrThrow({
      where: { id },
      include: {
        ...SERVICE_LIST_INCLUDE_ANY,
        child: {
          select: { id: true, lastName: true, firstName: true, middleName: true, status: true },
        },
        createdBy: { select: { id: true, fullName: true } },
        sale: {
          include: {
            soldBy: { select: { id: true, fullName: true } },
            responsibleAdmin: { select: { id: true, fullName: true } },
            branch: { select: { id: true, name: true } },
          },
        },
        transfers: {
          orderBy: { createdAt: 'desc' },
          include: {
            createdBy: { select: { id: true, fullName: true } },
            fromCondition: { include: CONDITION_INCLUDE },
            toCondition: { include: CONDITION_INCLUDE },
          },
        },
        changeRequests: {
          orderBy: { createdAt: 'desc' },
          include: {
            createdBy: { select: { id: true, fullName: true } },
            events: {
              orderBy: { createdAt: 'asc' },
              include: { actor: { select: { id: true, fullName: true } } },
            },
          },
        },
      },
    });
    const conditions = await this.prisma.childServiceCondition.findMany({
      where: { serviceId: id },
      orderBy: { version: 'desc' },
      include: CONDITION_INCLUDE,
    });
    const can = (p: Parameters<AccessContext['canAccess']>[0]) =>
      this.support.canOnService(ctx, p, scope);
    const active = row.status === 'ACTIVE';
    const state = (await this.paymentStates(ctx, [id])).get(id);
    const listItem = {
      ...toServiceListItem({
        ...row,
        changeRequests: row.changeRequests.filter((r) =>
          ['CREATED', 'CHECKED', 'APPROVED'].includes(r.status),
        ),
      }),
      ...state,
    };

    const parentEvents = await this.prisma.notification.findMany({
      where: {
        entityType: 'ServiceChangeRequest',
        entityId: { in: row.changeRequests.map((r) => r.id) },
        recipientParentId: { not: null },
      },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, delivery: true, createdAt: true },
    });
    const changeRequests: ChangeRequestView[] = [];
    for (const r of row.changeRequests) {
      const parentEvent = parentEvents.find((e) => e.entityId === r.id);
      const proposed = proposedOf(r.proposed);
      const open = ['CREATED', 'CHECKED', 'APPROVED'].includes(r.status);
      let preview: QuoteResult | null = null;
      let previewError: string | null = null;
      if (open && active) {
        try {
          const input = await this.changeBuildInput(
            this.prisma,
            ctx,
            id,
            proposed,
            dateOnly(r.effectiveFrom),
          );
          preview = toQuote(await this.builder.build(this.prisma, input));
        } catch (error) {
          previewError = error instanceof Error ? error.message : 'Условия недопустимы';
        }
      }
      const approver = can(PERMISSIONS.SERVICES_CHANGE_APPROVE);
      changeRequests.push({
        id: r.id,
        serviceId: id,
        status: r.status,
        effectiveFrom: dateOnly(r.effectiveFrom),
        reason: r.reason,
        proposed,
        preview,
        previewError,
        parentNotifiedAt: r.parentNotifiedAt?.toISOString() ?? null,
        parentEvent: parentEvent
          ? {
              delivery: parentEvent.delivery === 'DELIVERED' ? 'DELIVERED' : 'PENDING_CHANNEL',
              createdAt: parentEvent.createdAt.toISOString(),
            }
          : null,
        createdBy: r.createdBy,
        createdAt: r.createdAt.toISOString(),
        events: r.events.map((e) => ({
          id: e.id,
          action: e.action,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          comment: e.comment,
          actor: e.actor,
          createdAt: e.createdAt.toISOString(),
        })),
        abilities: {
          check: approver && r.status === 'CREATED' && active,
          approve: approver && r.status === 'CHECKED' && active,
          execute: approver && r.status === 'APPROVED' && active,
          reject: approver && open,
          cancel: open && (can(PERMISSIONS.SERVICES_CHANGE) || approver),
          notify:
            r.status === 'EXECUTED' &&
            !r.parentNotifiedAt &&
            (can(PERMISSIONS.SERVICES_CHANGE) || approver),
        },
      });
    }

    return {
      ...listItem,
      organizationId: row.organizationId,
      child: { id: row.child.id, fullName: fullName(row.child), status: row.child.status },
      voucherApplicationNumber: row.voucherApplicationNumber,
      voucherInfo:
        row.paymentType === 'REGULAR'
          ? null
          : (() => {
              const cur = conditions.find((c) => c.validTo === null) ?? conditions[0];
              return {
                paymentType: row.paymentType,
                applicationNumber: row.voucherApplicationNumber,
                createdAt: row.createdAt.toISOString(),
                surchargeAmount:
                  (row.paymentType === 'VOUCHER_WITH_SURCHARGE' && cur?.surchargeOption
                    ? cur.parentAmount
                    : cur?.surchargeAmount
                  )?.toFixed(2) ?? '0.00',
                surchargeOptionName: cur?.surchargeOption?.name ?? null,
                fundingAmount: cur?.voucherFundingAmount.toFixed(2) ?? '0.00',
              };
            })(),
      comment: row.comment,
      endComment: row.endComment,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      conditions: conditions.map(toConditionView),
      transfers: row.transfers.map((t) => ({
        id: t.id,
        transferDate: dateOnly(t.transferDate),
        from: {
          branch: t.fromCondition.branch.name,
          group: t.fromCondition.group?.name ?? null,
          coach: t.fromCondition.coach?.fullName ?? null,
        },
        to: {
          branch: t.toCondition.branch.name,
          group: t.toCondition.group?.name ?? null,
          coach: t.toCondition.coach?.fullName ?? null,
        },
        ...this.transferSplitView(t),
        reason: t.reason,
        createdBy: t.createdBy,
        createdAt: t.createdAt.toISOString(),
      })),
      changeRequests,
      sale: row.sale
        ? {
            saleType: row.sale.saleType,
            attribution: row.sale.attribution,
            branch: row.sale.branch,
            responsibleAdmin: row.sale.responsibleAdmin,
            soldBy: row.sale.soldBy,
            soldAt: row.sale.soldAt.toISOString(),
            gapReferenceDate: row.sale.gapReferenceDate
              ? dateOnly(row.sale.gapReferenceDate)
              : null,
            finalPrice: row.sale.finalPrice.toFixed(2),
          }
        : null,
      abilities: {
        change: active && can(PERMISSIONS.SERVICES_CHANGE),
        approve: active && can(PERMISSIONS.SERVICES_CHANGE_APPROVE),
        end: active && can(PERMISSIONS.SERVICES_END),
        transfer: active && can(PERMISSIONS.SERVICES_TRANSFER),
      },
    };
  }

  /**
   * ТЗ 2.1.13: две части расчётного месяца по дате перевода и признак «нужно финансовое
   * решение» (правило ограничения стоимости не утверждено — Q-E10). Суммы частей не считаются.
   */
  private transferSplitView(t: {
    transferDate: Date;
    fromCondition: {
      validFrom: Date;
      finalPrice: Prisma.Decimal;
      tariffSnapshot: Prisma.JsonValue;
    };
    toCondition: { finalPrice: Prisma.Decimal; tariffSnapshot: Prisma.JsonValue };
  }) {
    const snap = (v: Prisma.JsonValue) =>
      v as { name: string; lessonsPerWeek: number | null; lessonsPerMonth: number | null };
    const from = snap(t.fromCondition.tariffSnapshot);
    const to = snap(t.toCondition.tariffSnapshot);
    const transferDate = dateOnly(t.transferDate);
    const split = transferSplit(
      transferDate,
      {
        validFrom: dateOnly(t.fromCondition.validFrom),
        monthlyPrice: t.fromCondition.finalPrice,
        tariffName: from.name,
        lessonsPerWeek: from.lessonsPerWeek,
        lessonsPerMonth: from.lessonsPerMonth,
      },
      {
        validFrom: transferDate,
        monthlyPrice: t.toCondition.finalPrice,
        tariffName: to.name,
        lessonsPerWeek: to.lessonsPerWeek,
        lessonsPerMonth: to.lessonsPerMonth,
      },
    );
    const part = (p: NonNullable<typeof split.before>) => ({
      from: p.from,
      to: p.to,
      monthlyPrice: p.monthlyPrice.toFixed(2),
      tariff: p.tariff,
    });
    return {
      split: {
        month: split.month,
        before: split.before ? part(split.before) : null,
        after: part(split.after),
      },
      financeDecisionRequired: split.financeDecisionRequired,
    };
  }

  /**
   * Отчёт Q-CF-01 (Замечания 1.1): действующие услуги, плановая дата окончания которых не конец
   * месяца (созданы по прежнему правилу «+N мес. − 1 день»). Только чтение, данные не меняются.
   */
  async calendarMismatch(ctx: AccessContext): Promise<CalendarMismatchItem[]> {
    const scope = ctx.scopeFilter(PERMISSIONS.SERVICES_READ);
    if (scope.kind === 'none') throw AppException.forbidden();
    const rows = await this.prisma.childService.findMany({
      where: {
        status: 'ACTIVE',
        plannedEndDate: { not: null },
        ...(scope.kind === 'scoped'
          ? {
              OR: [
                { organizationId: { in: scope.organizationIds } },
                { branchId: { in: scope.branchIds } },
              ],
            }
          : {}),
      },
      orderBy: { plannedEndDate: 'asc' },
      select: {
        id: true,
        childId: true,
        startDate: true,
        plannedEndDate: true,
        branch: { select: { id: true, name: true } },
        tariff: { select: { name: true } },
        child: { select: { lastName: true, firstName: true, middleName: true } },
      },
    });
    return rows
      .filter((r) => !isMonthEnd(dateOnly(r.plannedEndDate as Date)))
      .map((r) => ({
        serviceId: r.id,
        childId: r.childId,
        childName: fullName(r.child),
        branch: r.branch,
        tariffName: r.tariff.name,
        startDate: dateOnly(r.startDate),
        plannedEndDate: dateOnly(r.plannedEndDate as Date),
        monthEnd: monthEnd(dateOnly(r.plannedEndDate as Date)),
      }));
  }

  /** Журнал аудита по услуге (история изменений, ТЗ 2.1.12). */
  async history(ctx: AccessContext, id: string) {
    await this.support.assertService(ctx, id);
    const rows = await this.prisma.auditLog.findMany({
      where: { entityType: 'ChildService', entityId: id },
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
