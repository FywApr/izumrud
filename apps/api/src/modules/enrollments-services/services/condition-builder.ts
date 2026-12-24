import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ENROLLABLE_CATEGORIES,
  MAX_DURATION_MONTHS,
  MEDICAL_STATUS_LABELS,
  type MedicalStatus,
  VOUCHER_CATEGORIES,
  type DiscountInput,
  type QuoteResult,
  type SaleType,
  type ServicePaymentType,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { computeMedicalStatus } from '../../children-parents/shared/medical.js';
import { dateOnly, parseDateOnly, todayIso } from '../../children-parents/shared/normalize.js';
import { isRealDate } from '../../children-parents/shared/validation.js';
import {
  RuleViolation,
  classifySale,
  computePrice,
  groupTariffAvailability,
  plannedEndDate,
  requiresGroup,
  resolveDiscount,
  selectPriceVersion,
  tariffAvailableInBranch,
  validateSelectedSlots,
  versionsForCoachCategory,
  type ChildTimeInput,
  type PaymentInput,
  type PriceBreakdown,
  type ResolvedDiscount,
  type SaleClassification,
  type SlotShape,
} from '../domain/enrollment-rules.js';
import { largeFamilyDocumentProblem, pickCertificate } from '../discounts/discount-bases.rules.js';
import { TARIFF_INCLUDE, toPriceCandidates, type TariffRow } from '../tariffs/tariffs.service.js';

export type Db = Prisma.TransactionClient | PrismaService;

export interface BuildInput {
  child: { id: string; organizationId: string };
  branchId: string;
  groupId?: string | null;
  coachId?: string | null;
  tariffId: string;
  slotIds: string[];
  /** Дата начала действия условий (начало услуги / дата изменения / дата перевода). */
  validFrom: string;
  /** Дата, на которую определяется цена (ТЗ 2.1.7: дата оформления). */
  priceDate: string;
  durationMonths: number;
  discount: DiscountInput;
  /** Тип продажи уже определён при оформлении (изменение/перевод); иначе — классифицировать. */
  saleType?: SaleType | null;
  /** Исключить услугу из классификации и из подсчёта занятости группы. */
  serviceId?: string;
  /** Сохранить зафиксированную цену (тот же тариф и филиал) — ТЗ 2.2.1. */
  keepPrice?: {
    priceVersionId: string;
    basePrice: Prisma.Decimal;
    surchargeAmount: Prisma.Decimal;
  } | null;
  canGrantSpecial: boolean;
  /** Время ребёнка по дням (Замечания 1.4); по умолчанию — начало занятия группы. */
  childTimes?: ChildTimeInput[];
  /**
   * Тип оплаты (Замечания 1.6): только групповые тарифы. `carried` — тип и доплата переносятся из
   * действующих условий (изменение/перевод): архивная доплата допускается.
   */
  payment?: { type: ServicePaymentType; surchargeOptionId?: string | null; carried?: boolean };
  /** Перевод (ТЗ 2.1.13): действующая скидка переносится как есть, без повторного расчёта сроков. */
  carriedDiscount?: ResolvedDiscount;
  /**
   * С3: уже действующая «Многодетная» при изменении условий не пересматривается (прежние услуги не меняются);
   * для нового оформления и для смены вида скидки на «Многодетную» нужно действующее удостоверение.
   */
  skipLargeFamilyDocument?: boolean;
}

export interface BuiltCondition {
  branch: { id: string; name: string; organizationId: string };
  group: { id: string; name: string } | null;
  coachId: string | null;
  tariff: TariffRow;
  priceVersionId: string;
  priceVersionEffectiveFrom: string;
  priceScope: TariffRow['priceVersions'][number]['scope'];
  slots: SlotShape[];
  discount: ResolvedDiscount;
  price: PriceBreakdown;
  sale: SaleClassification;
  plannedEndDate: string;
  notes: string[];
  /** Категория тренера на дату расчёта (ТЗ 2.2.3). */
  coachCategory: { id: string; name: string } | null;
  paymentType: ServicePaymentType;
  surchargeOption: { id: string; name: string; amount: Prisma.Decimal } | null;
  /** Меддопуск — только предупреждение (ТЗ 2.1.28: не блокирует оформление). */
  medical: { status: MedicalStatus; validUntil: string | null };
  /** Текущий ответственный администратор ребёнка в филиале (атрибуция продажи, ТЗ 2.1.10). */
  responsible: { assignmentId: string; userId: string; fullName: string } | null;
}

const money = (d: Prisma.Decimal) => d.toFixed(2);

export function toQuote(built: BuiltCondition): QuoteResult {
  return {
    saleType: built.sale.saleType,
    priceVersionId: built.priceVersionId,
    currency: 'KZT',
    basePrice: money(built.price.basePrice),
    discountType: built.discount.type,
    discountPercent: built.discount.percent.toFixed(2),
    discountAmount: money(built.price.discountAmount),
    discountValidUntil: built.discount.validUntil,
    surchargeAmount: money(built.price.surchargeAmount),
    finalPrice: money(built.price.finalPrice),
    voucherFundingAmount: money(built.price.voucherFundingAmount),
    parentAmount: money(built.price.parentAmount),
    plannedEndDate: built.plannedEndDate,
    notes: built.notes,
    medical: built.medical,
    responsibleAdmin: built.responsible
      ? { id: built.responsible.userId, fullName: built.responsible.fullName }
      : null,
    // Замечания, раздел 2: категория тренера относится только к тарифам с ценой по категории.
    coachCategory: built.tariff.priceByCoachCategory ? built.coachCategory : null,
    paymentType: built.paymentType,
    slots: built.slots.map(slotView),
  };
}

export function slotView(s: SlotShape) {
  return {
    slotId: s.id,
    dayOfWeek: s.dayOfWeek,
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    childStartMinute: s.childStartMinute ?? null,
    childEndMinute: s.childEndMinute ?? null,
  };
}

/** Данные для создания версии условий в БД. */
export function conditionData(
  built: BuiltCondition,
  input: { durationMonths: number; validFrom: string; reason: string | null; userId: string },
) {
  const t = built.tariff;
  return {
    validFrom: parseDateOnly(input.validFrom),
    branchId: built.branch.id,
    groupId: built.group?.id ?? null,
    coachId: built.coachId,
    tariffId: t.id,
    priceVersionId: built.priceVersionId,
    tariffSnapshot: {
      name: t.name,
      category: t.category,
      lessonsPerWeek: t.lessonsPerWeek,
      lessonsPerMonth: t.lessonsPerMonth,
      lessonDurationMinutes: t.lessonDurationMinutes,
      validityDays: t.validityDays,
      priceEffectiveFrom: built.priceVersionEffectiveFrom,
      priceScope: built.priceScope,
      coachCategory: built.coachCategory,
    },
    durationMonths: input.durationMonths,
    basePrice: built.price.basePrice,
    discountType: built.discount.type,
    discountPercent: built.discount.percent,
    discountAmount: built.price.discountAmount,
    discountValidUntil: built.discount.validUntil ? parseDateOnly(built.discount.validUntil) : null,
    discountRelativeChildId: built.discount.relativeChildId,
    discountReason: built.discount.reason,
    surchargeAmount: built.price.surchargeAmount,
    paymentType: built.paymentType,
    surchargeOptionId: built.surchargeOption?.id ?? null,
    finalPrice: built.price.finalPrice,
    voucherFundingAmount: built.price.voucherFundingAmount,
    parentAmount: built.price.parentAmount,
    reason: input.reason,
    createdById: input.userId,
    slots: {
      create: built.slots.map((s) => ({
        slotId: s.id,
        dayOfWeek: s.dayOfWeek,
        startMinute: s.startMinute,
        endMinute: s.endMinute,
        childStartMinute: s.childStartMinute ?? null,
        childEndMinute: s.childEndMinute ?? null,
      })),
    },
  };
}

/**
 * Единая серверная проверка и расчёт условий услуги: используется предварительным расчётом,
 * оформлением, изменением условий и переводом. Каскад «филиал → тренер → группа → тариф → дни»
 * (ТЗ 2.1.7) проверяется полностью независимо от того, что прислал клиент.
 */
@Injectable()
export class ConditionBuilder {
  async build(db: Db, input: BuildInput): Promise<BuiltCondition> {
    try {
      return await this.buildUnsafe(db, input);
    } catch (error) {
      if (error instanceof RuleViolation) {
        // С5: нарушение, привязанное к полю, возвращается как 400 с details — форма подсвечивает поле.
        if (error.field)
          throw new AppException('VALIDATION_ERROR', error.message, HttpStatus.BAD_REQUEST, [
            { field: error.field, messages: [error.message] },
          ]);
        throw AppException.badRequest(error.message);
      }
      throw error;
    }
  }

  private async buildUnsafe(db: Db, input: BuildInput): Promise<BuiltCondition> {
    if (!isRealDate(input.validFrom)) throw new RuleViolation('Некорректная дата начала');
    if (
      !Number.isInteger(input.durationMonths) ||
      input.durationMonths < 1 ||
      input.durationMonths > MAX_DURATION_MONTHS
    )
      throw new RuleViolation(`Длительность — от 1 до ${MAX_DURATION_MONTHS} мес.`);

    const branch = await db.branch.findUnique({
      where: { id: input.branchId },
      select: { id: true, name: true, organizationId: true, city: true, status: true },
    });
    if (!branch || branch.status !== 'ACTIVE')
      throw new RuleViolation('Филиал не найден или в архиве');
    if (branch.organizationId !== input.child.organizationId)
      throw new RuleViolation('Филиал относится к другой организации, чем ребёнок');

    const tariff = await db.tariff.findUnique({
      where: { id: input.tariffId },
      include: TARIFF_INCLUDE,
    });
    if (!tariff || tariff.status !== 'ACTIVE')
      throw new RuleViolation('Тариф не найден или в архиве');
    if (!ENROLLABLE_CATEGORIES.includes(tariff.category))
      throw new RuleViolation('Пробное занятие оформляется записью на пробное, а не абонементом');
    if (
      !tariffAvailableInBranch(
        {
          territory: tariff.territory,
          territoryCity: tariff.territoryCity,
          branchIds: tariff.branches.map((b) => b.branch.id),
        },
        branch,
      )
    )
      throw new RuleViolation('Тариф не действует в выбранном филиале');

    const notes: string[] = [];
    let group: { id: string; name: string } | null = null;
    let coachId: string | null;
    let slots: SlotShape[];

    if (requiresGroup(tariff.category)) {
      if (!input.groupId) throw new RuleViolation('Выберите группу');
      const row = await db.group.findUnique({
        where: { id: input.groupId },
        include: {
          slots: {
            where: { archivedAt: null },
            select: { id: true, dayOfWeek: true, startMinute: true, endMinute: true },
          },
          tariffOverrides: { where: { revokedAt: null }, select: { tariffId: true, mode: true } },
        },
      });
      if (!row || row.status !== 'ACTIVE' || row.branchId !== branch.id)
        throw new RuleViolation('Группа не найдена в выбранном филиале');
      if (input.coachId && input.coachId !== row.coachId)
        throw new RuleViolation('Группу ведёт другой тренер');
      const reason = groupTariffAvailability(tariff, row);
      if (reason) throw new RuleViolation(`Тариф несовместим с группой: ${reason}`);
      slots = validateSelectedSlots(tariff, row.slots, input.slotIds, input.childTimes);
      group = { id: row.id, name: row.name };
      coachId = row.coachId;
      const occupied = await db.childService.count({
        where: {
          groupId: row.id,
          status: 'ACTIVE',
          ...(input.serviceId ? { id: { not: input.serviceId } } : {}),
        },
      });
      // ТЗ 2.1.19: заполненность от лимита — предупреждение (запрет сверх лимита не определён, Q-B3).
      if (occupied >= row.capacity)
        notes.push(`Группа заполнена: ${occupied} из ${row.capacity} мест`);
    } else {
      if (input.groupId) throw new RuleViolation('Тариф этой категории оформляется без группы');
      if (!input.coachId) throw new RuleViolation('Выберите тренера');
      const coach = await db.coach.findFirst({
        where: {
          id: input.coachId,
          status: 'ACTIVE',
          organizationId: branch.organizationId,
          branches: { some: { branchId: branch.id } },
        },
      });
      if (!coach) throw new RuleViolation('Тренер не работает в выбранном филиале');
      coachId = coach.id;
      slots = validateSelectedSlots(tariff, [], input.slotIds, input.childTimes);
    }

    // ТЗ 2.2.3: категория тренера определяет цену индивидуального/дополнительного занятия.
    const coachRow = coachId
      ? await db.coach.findUnique({
          where: { id: coachId },
          select: { category: { select: { id: true, name: true } } },
        })
      : null;
    const coachCategory = coachRow?.category ?? null;

    // Тип оплаты (Замечания 1.6; ADR-050). Прежние ваучерные категории тарифов считаются по
    // категории (история сохраняется), их тип оплаты выводится из категории.
    const legacyVoucher = VOUCHER_CATEGORIES.includes(tariff.category);
    const paymentType: ServicePaymentType = legacyVoucher
      ? (tariff.category as ServicePaymentType)
      : (input.payment?.type ?? 'REGULAR');
    let surchargeOption: BuiltCondition['surchargeOption'] = null;
    if (!legacyVoucher && paymentType !== 'REGULAR') {
      if (tariff.category !== 'GROUP')
        throw new RuleViolation('Ваучер возможен только для группового тарифа');
      if (paymentType === 'VOUCHER_WITH_SURCHARGE') {
        if (!input.payment?.surchargeOptionId)
          throw new RuleViolation('Выберите сумму доплаты из справочника');
        const option = await db.voucherSurchargeOption.findUnique({
          where: { id: input.payment.surchargeOptionId },
        });
        if (!option || (option.status !== 'ACTIVE' && !input.payment.carried))
          throw new RuleViolation('Сумма доплаты не найдена в справочнике или в архиве');
        surchargeOption = { id: option.id, name: option.name, amount: option.amount };
      } else if (input.payment?.surchargeOptionId)
        throw new RuleViolation('Доплата выбирается только для типа «Ваучер с доплатой»');
    } else if (legacyVoucher) {
      if (input.payment && input.payment.type !== 'REGULAR' && input.payment.type !== paymentType)
        throw new RuleViolation('Тип оплаты прежнего ваучерного тарифа не меняется');
    }
    if (input.payment?.surchargeOptionId && paymentType === 'REGULAR')
      throw new RuleViolation('Доплата выбирается только для типа «Ваучер с доплатой»');
    const paymentInput: PaymentInput | undefined =
      !legacyVoucher && paymentType !== 'REGULAR'
        ? { type: paymentType, surchargeAmount: surchargeOption?.amount ?? null }
        : undefined;

    // Цена (ТЗ 2.2.1): зафиксированная или действующая на дату оформления для филиала.
    let priceVersionId: string;
    let basePrice: Prisma.Decimal;
    let surcharge: Prisma.Decimal | null;
    let effectiveFrom: string;
    let scope: TariffRow['priceVersions'][number]['scope'];
    if (input.keepPrice) {
      const kept = tariff.priceVersions.find((v) => v.id === input.keepPrice!.priceVersionId);
      if (!kept) throw new RuleViolation('Зафиксированная версия цены не найдена');
      priceVersionId = kept.id;
      basePrice = input.keepPrice.basePrice;
      surcharge = input.keepPrice.surchargeAmount;
      effectiveFrom = dateOnly(kept.effectiveFrom);
      scope = kept.scope;
    } else {
      const version = selectPriceVersion(
        versionsForCoachCategory(
          toPriceCandidates(tariff),
          tariff.priceByCoachCategory,
          coachCategory?.id ?? null,
        ),
        branch,
        input.priceDate,
      );
      if (!version)
        throw new RuleViolation(
          tariff.priceByCoachCategory
            ? `Для категории тренера «${coachCategory?.name ?? '—'}» не задана цена на дату оформления`
            : 'Для тарифа не задана цена на дату оформления в этом филиале',
        );
      const row = tariff.priceVersions.find((v) => v.id === version.id)!;
      priceVersionId = version.id;
      basePrice = version.amount;
      surcharge = version.surchargeAmount;
      effectiveFrom = version.effectiveFrom;
      scope = row.scope;
    }

    // Классификация продажи (ТЗ 2.1.10) — только сервер.
    let sale: SaleClassification;
    if (input.saleType !== undefined) {
      sale = {
        saleType: input.saleType,
        previousServiceId: null,
        gapReferenceDate: null,
        attribution: null,
      };
    } else {
      const previous = await db.childService.findMany({
        where: {
          childId: input.child.id,
          ...(input.serviceId ? { id: { not: input.serviceId } } : {}),
        },
        select: { id: true, category: true, status: true, endedOn: true },
      });
      sale = classifySale(
        tariff.category,
        input.validFrom,
        previous.map((p) => ({ ...p, endedOn: p.endedOn ? dateOnly(p.endedOn) : null })),
      );
    }

    const discount =
      input.carriedDiscount ??
      resolveDiscount(input.discount, {
        category: tariff.category,
        saleType: sale.saleType,
        durationMonths: input.durationMonths,
        startDate: input.validFrom,
        canGrantSpecial: input.canGrantSpecial,
        paymentType,
      });
    if (discount.relativeChildId && !input.carriedDiscount) {
      // ТЗ 2.1.11: родственник — ребёнок того же родителя.
      if (discount.relativeChildId === input.child.id)
        throw new RuleViolation(
          'Родственником не может быть сам ребёнок',
          'discount.relativeChildId',
        );
      const shared = await db.childParentRelation.count({
        where: {
          childId: discount.relativeChildId,
          parent: { children: { some: { childId: input.child.id } } },
        },
      });
      if (shared === 0)
        throw new RuleViolation(
          'Родственник должен быть ребёнком того же родителя',
          'discount.relativeChildId',
        );
    }

    // С3: «Многодетная» — только при действующем удостоверении (новый документ «Удостоверение многодетной
    // семьи», срок обязателен). Уже действующие услуги с этой скидкой не пересматриваются.
    if (
      discount.type === 'LARGE_FAMILY' &&
      !input.carriedDiscount &&
      !input.skipLargeFamilyDocument
    ) {
      const certificates = await db.childDocument.findMany({
        where: {
          childId: input.child.id,
          documentType: 'LARGE_FAMILY_CERTIFICATE',
          status: 'ACTIVE',
        },
        select: { id: true, expiresAt: true },
      });
      const facts = certificates.map((d) => ({
        id: d.id,
        expiresAt: d.expiresAt ? dateOnly(d.expiresAt) : null,
        active: true,
      }));
      const problem = largeFamilyDocumentProblem(facts, input.validFrom);
      if (problem) throw new RuleViolation(problem, 'discount.type');
      const best = pickCertificate(facts)!;
      if (discount.validUntil && best.expiresAt && discount.validUntil > best.expiresAt)
        notes.push(
          `Срок скидки позже срока удостоверения многодетной семьи (${best.expiresAt.split('-').reverse().join('.')}). Проверьте срок.`,
        );
    }
    // С1: ссылка на основание профиля — только действующее основание этого ребёнка того же вида.
    if (input.discount.basisId && !input.carriedDiscount) {
      const basis = await db.childDiscountBasis.findFirst({
        where: { childId: input.child.id, rootId: input.discount.basisId },
        orderBy: { version: 'desc' },
        select: { discountType: true, archivedAt: true },
      });
      if (!basis || basis.archivedAt || basis.discountType !== discount.type)
        throw new RuleViolation(
          'Основание скидки не найдено или не соответствует выбранному виду скидки',
          'discount.basisId',
        );
    }

    const price = computePrice(
      tariff.category,
      basePrice,
      surcharge,
      discount.percent,
      paymentInput,
    );
    if (legacyVoucher || paymentType !== 'REGULAR')
      notes.push('Ваучерное финансирование и доплата родителя учитываются раздельно');

    // ТЗ 2.1.28 (пометка заказчика): меддопуск — предупреждение, сохранение не запрещается.
    const [docs, suspensions] = await Promise.all([
      db.childDocument.findMany({
        where: { childId: input.child.id, documentType: 'MEDICAL_CERTIFICATE', status: 'ACTIVE' },
        select: { validFrom: true, expiresAt: true, verificationStatus: true },
      }),
      db.childMedicalSuspension.findMany({
        where: { childId: input.child.id },
        select: { startsOn: true, endsOn: true, liftedAt: true },
      }),
    ]);
    const medicalSummary = computeMedicalStatus(docs, suspensions, todayIso());
    const medical = { status: medicalSummary.status, validUntil: medicalSummary.validUntil };
    if (medical.status !== 'CLEARED')
      notes.push(
        `Медицинский допуск: «${MEDICAL_STATUS_LABELS[medical.status]}». Оформление не блокируется — напомните родителю о справке.`,
      );

    // ТЗ 2.1.10 (ред. 1.1): продление и возврат атрибутируются ответственному администратору
    // филиала. Снимок берётся на дату оформления; если не назначен — продажа без атрибуции.
    const assignment = await db.childResponsibleAdmin.findFirst({
      where: { childId: input.child.id, branchId: branch.id, validTo: null },
      select: { id: true, userId: true, user: { select: { fullName: true } } },
    });
    const responsible = assignment
      ? {
          assignmentId: assignment.id,
          userId: assignment.userId,
          fullName: assignment.user.fullName,
        }
      : null;
    if (
      !responsible &&
      input.saleType === undefined &&
      (sale.saleType === 'RENEWAL' || sale.saleType === 'RETURNING_CLIENT')
    )
      notes.push(
        'Ответственный администратор филиала не назначен: продажа будет сохранена без атрибуции администратору.',
      );

    return {
      branch: { id: branch.id, name: branch.name, organizationId: branch.organizationId },
      group,
      coachId,
      tariff,
      priceVersionId,
      priceVersionEffectiveFrom: effectiveFrom,
      priceScope: scope,
      slots,
      discount,
      price,
      sale,
      plannedEndDate: plannedEndDate(input.validFrom, input.durationMonths),
      notes,
      coachCategory,
      paymentType,
      surchargeOption,
      medical,
      responsible,
    };
  }
}

/**
 * Копирование выбранных дней при создании новой версии условий (перерасчёт, перевод): сохраняет
 * время ребёнка (Замечания 1.4). Использовать вместо ручного маппинга слотов.
 */
export function copyConditionSlots(
  slots: readonly {
    slotId: string;
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
    childStartMinute: number | null;
    childEndMinute: number | null;
  }[],
) {
  return slots.map((s) => ({
    slotId: s.slotId,
    dayOfWeek: s.dayOfWeek,
    startMinute: s.startMinute,
    endMinute: s.endMinute,
    childStartMinute: s.childStartMinute,
    childEndMinute: s.childEndMinute,
  }));
}

/** Поля типа оплаты версии условий, которые переносятся в копию (Замечания 1.6). */
export function copyPaymentFields(c: {
  paymentType: ServicePaymentType;
  surchargeOptionId: string | null;
}) {
  return { paymentType: c.paymentType, surchargeOptionId: c.surchargeOptionId };
}
