import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type ChargeCalculation,
  type MassRecalcChargeRow,
  type MassRecalcPreview,
  type MassRecalcView,
  type TariffCategory,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { fullName } from '../children-parents/shared/normalize.js';
import {
  computePrice,
  selectPriceVersion,
  versionsForCoachCategory,
  type PaymentInput,
} from '../enrollments-services/domain/enrollment-rules.js';
import {
  copyConditionSlots,
  copyPaymentFields,
} from '../enrollments-services/services/condition-builder.js';
import { TariffsService } from '../enrollments-services/tariffs/tariffs.service.js';
import type { PriceVersionInputDto } from '../enrollments-services/tariffs/tariffs.dto.js';
import { conditionForBilling } from './charges.service.js';
import { addDays, computeMonthlyCharge, nextMonth } from './domain/billing.js';
import { D, ZERO, money } from './domain/money.js';
import { FinanceOps } from './finance-ops.js';
import {
  FinanceCore,
  asDate,
  currentMonth,
  dateOnly,
  person,
  ym,
  type Db,
} from './finance-core.js';

interface Candidate {
  serviceId: string;
  category: TariffCategory;
  childId: string;
  childName: string;
  branch: { id: string; name: string };
  condition: Prisma.ChildServiceConditionGetPayload<{ include: { slots: true } }>;
  newBase: Prisma.Decimal;
  newSurcharge: Prisma.Decimal | null;
  price: ReturnType<typeof computePrice>;
  /** Дата начала новой версии условий. */
  newFrom: string;
}

type PriceVersionRow = Prisma.TariffPriceVersionGetPayload<{
  include: { branches: { select: { branchId: true } } };
}>;

/** Цена, вводимая при изменении задним числом (версия создаётся при подтверждении). */
export type RetroPriceInput = PriceVersionInputDto;
export interface MassRecalcDto {
  /** Существующая версия цены — обычный путь (будущий месяц). */
  priceVersionId?: string;
  effectiveFrom?: string;
  retroactive?: boolean;
  /** Новая цена — задним числом; её `effectiveFrom` определяет месяц изменения. */
  price?: RetroPriceInput;
}
const effectiveOf = (dto: MassRecalcDto): string => {
  const v = dto.retroactive ? dto.price?.effectiveFrom : dto.effectiveFrom;
  if (!v)
    throw AppException.validation([
      {
        field: dto.retroactive ? 'price' : 'effectiveFrom',
        messages: [dto.retroactive ? 'Укажите новую цену и дату начала' : 'Укажите дату начала'],
      },
    ]);
  return v;
};

const LEGACY_VOUCHER: readonly TariffCategory[] = ['VOUCHER', 'VOUCHER_WITH_SURCHARGE'];

/** Новая цена условий по версии цены; тип оплаты (ваучер) — по условиям услуги (Замечания 1.6). */
function priceFor(
  category: TariffCategory,
  condition: {
    paymentType: 'REGULAR' | 'VOUCHER' | 'VOUCHER_WITH_SURCHARGE';
    parentAmount: Prisma.Decimal;
    surchargeAmount: Prisma.Decimal;
    discountPercent: Prisma.Decimal;
  },
  version: { amount: Prisma.Decimal; surchargeAmount: Prisma.Decimal | null },
) {
  if (condition.paymentType !== 'REGULAR' && !LEGACY_VOUCHER.includes(category)) {
    const payment: PaymentInput = {
      type: condition.paymentType,
      surchargeAmount:
        condition.paymentType === 'VOUCHER_WITH_SURCHARGE' ? condition.parentAmount : null,
    };
    return {
      surcharge: payment.surchargeAmount,
      price: computePrice(category, version.amount, null, condition.discountPercent, payment),
    };
  }
  const surcharge =
    category === 'VOUCHER_WITH_SURCHARGE'
      ? (version.surchargeAmount ?? condition.surchargeAmount)
      : null;
  return {
    surcharge,
    price: computePrice(category, version.amount, surcharge, condition.discountPercent),
  };
}

/**
 * Массовый перерасчёт действующих привязок тарифа (ТЗ 2.2.1): отдельная защищённая операция,
 * не выполняется при обычном редактировании справочника. С выбранной даты (первое число
 * будущего месяца) у действующих услуг закрывается текущая версия условий и создаётся новая —
 * по выбранной версии цены, с прежней скидкой и днями. Прошлые месяцы и начисления не меняются.
 */
@Injectable()
export class MassRecalcService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
    private readonly ops: FinanceOps,
    private readonly tariffs: TariffsService,
  ) {}

  async preview(
    ctx: AccessContext,
    tariffId: string,
    dto: MassRecalcDto,
  ): Promise<MassRecalcPreview> {
    this.assertAllowed(ctx, dto.retroactive);
    const { tariff, version, candidates, skipped, charges, skippedCharges } = await this.collect(
      this.prisma,
      tariffId,
      dto,
    );
    const total = charges.reduce((a, c) => a.add(D(c.row.difference)), ZERO);
    const services = new Set([
      ...candidates.map((c) => c.serviceId),
      ...charges.flatMap((c) => (c.row.serviceId ? [c.row.serviceId] : [])),
    ]);
    const children = new Set([
      ...candidates.map((c) => c.childId),
      ...charges.map((c) => c.row.child.id),
    ]);
    return {
      tariff: { id: tariff.id, name: tariff.name },
      priceVersion: {
        id: version.id,
        amount: money(version.amount),
        effectiveFrom: dateOnly(version.effectiveFrom),
        scope: version.scope,
      },
      effectiveFrom: effectiveOf(dto),
      retroactive: Boolean(dto.retroactive),
      services: dto.retroactive ? services.size : candidates.length,
      children: dto.retroactive ? children.size : new Set(candidates.map((c) => c.childId)).size,
      rows: candidates.map((c) => ({
        serviceId: c.serviceId,
        child: { id: c.childId, fullName: c.childName },
        branch: c.branch,
        oldPrice: money(c.condition.basePrice),
        newPrice: money(c.newBase),
        oldFinal: money(c.condition.finalPrice),
        newFinal: money(c.price.finalPrice),
      })),
      charges: charges.map((c) => c.row),
      totalDifference: money(total),
      skipped,
      skippedCharges,
    };
  }

  async apply(
    ctx: AccessContext,
    user: RequestUser,
    tariffId: string,
    dto: MassRecalcDto & {
      reason: string;
      requestKey: string;
      expectedServices: number;
      expectedTotal?: string;
      retroactive?: boolean;
    },
    client: ClientInfo,
  ): Promise<MassRecalcView> {
    this.assertAllowed(ctx, dto.retroactive);
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([
        { field: 'reason', messages: ['Укажите основание (решение руководства)'] },
      ]);
    const repeat = await this.prisma.tariffMassRecalculation.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (repeat) return this.view(repeat);
    const effectiveFrom = effectiveOf(dto);
    const pre = await this.collect(this.prisma, tariffId, dto);
    const retro = Boolean(dto.retroactive);
    const countServices = (c: typeof pre) =>
      retro
        ? new Set([
            ...c.candidates.map((x) => x.serviceId),
            ...c.charges.flatMap((x) => (x.row.serviceId ? [x.row.serviceId] : [])),
          ]).size
        : c.candidates.length;
    if (countServices(pre) !== dto.expectedServices)
      throw AppException.conflict(
        'Состав затронутых услуг изменился после предварительного расчёта. Повторите расчёт.',
      );
    if (!pre.candidates.length && !pre.charges.length)
      throw AppException.conflict('Нет действующих привязок для перерасчёта');
    const massId = randomUUID();
    const previousVersion = retro
      ? await this.prisma.tariffPriceVersion.findFirst({
          where: {
            tariffId,
            id: { not: pre.version.id },
            effectiveFrom: { lt: pre.version.effectiveFrom },
          },
          orderBy: { effectiveFrom: 'desc' },
          select: { id: true },
        })
      : null;
    if (retro) {
      const orgs = new Set(pre.charges.map((c) => c.organizationId));
      for (const org of orgs) await this.core.assertOpen(org, currentMonth(), this.prisma);
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const details: Record<string, unknown>[] = [];
      // Задним числом: версия цены создаётся здесь же, в одной транзакции с корректировками.
      let createdVersion: PriceVersionRow | null = null;
      if (retro) {
        const { versionId } = await this.tariffs.createPriceVersionTx(
          tx,
          tariffId,
          dto.price as PriceVersionInputDto,
          { retroactive: true, client, reason },
          user,
        );
        createdVersion = await tx.tariffPriceVersion.findUniqueOrThrow({
          where: { id: versionId },
          include: { branches: { select: { branchId: true } } },
        });
      }
      const childIds = new Set([
        ...pre.candidates.map((c) => c.childId),
        ...pre.charges.map((c) => c.row.child.id),
      ]);
      for (const childId of [...childIds].sort()) await this.core.lockChild(tx, childId);
      // Под блокировкой суммы пересчитываются заново: итог не должен измениться с предпросмотра.
      const locked = await this.collect(tx, tariffId, dto, createdVersion);
      const versionId = locked.version.id;
      if (countServices(locked) !== dto.expectedServices)
        throw AppException.conflict('Состав затронутых услуг изменился. Повторите расчёт.');
      const adjustmentsTotalRaw = locked.charges.reduce((a, c) => a.add(D(c.row.difference)), ZERO);
      if (dto.expectedTotal !== undefined && !adjustmentsTotalRaw.eq(D(dto.expectedTotal)))
        throw AppException.conflict(
          `Сумма разницы изменилась с предпросмотра (${money(adjustmentsTotalRaw)} ₸). Повторите расчёт.`,
        );
      for (const c of locked.candidates) {
        const fresh = await tx.childServiceCondition.findUnique({
          where: { id: c.condition.id },
          select: { validTo: true },
        });
        if (!fresh || fresh.validTo)
          throw AppException.conflict('Условия услуги изменились. Повторите расчёт.');
        await tx.childServiceCondition.update({
          where: { id: c.condition.id },
          data: { validTo: asDate(addDays(c.newFrom, -1)) },
        });
        const k = c.condition;
        const next = await tx.childServiceCondition.create({
          data: {
            serviceId: k.serviceId,
            version: k.version + 1,
            kind: 'CONDITIONS_CHANGED',
            validFrom: asDate(c.newFrom),
            branchId: k.branchId,
            groupId: k.groupId,
            coachId: k.coachId,
            tariffId: k.tariffId,
            priceVersionId: versionId,
            tariffSnapshot: k.tariffSnapshot as Prisma.InputJsonValue,
            durationMonths: k.durationMonths,
            basePrice: c.newBase,
            discountType: k.discountType,
            discountPercent: k.discountPercent,
            discountAmount: c.price.discountAmount,
            discountValidUntil: k.discountValidUntil,
            discountRelativeChildId: k.discountRelativeChildId,
            discountReason: k.discountReason,
            // Новый тип оплаты: доплата хранится в parent_amount, surcharge_amount = 0 (money_check).
            surchargeAmount:
              k.paymentType !== 'REGULAR' && !LEGACY_VOUCHER.includes(c.category)
                ? D(0)
                : c.price.surchargeAmount,
            finalPrice: c.price.finalPrice,
            voucherFundingAmount: c.price.voucherFundingAmount,
            parentAmount: c.price.parentAmount,
            ...copyPaymentFields(k),
            currency: k.currency,
            reason: `${retro ? 'Изменение цены задним числом' : 'Массовый перерасчёт'}: ${reason}`,
            createdById: user.id,
            slots: {
              create: copyConditionSlots(k.slots),
            },
          },
        });
        details.push({
          serviceId: c.serviceId,
          childId: c.childId,
          fromConditionId: k.id,
          toConditionId: next.id,
          validFrom: c.newFrom,
          oldFinal: money(k.finalPrice),
          newFinal: money(c.price.finalPrice),
        });
      }
      // Задним числом: прошлые начисления не меняются, разница — корректировками в текущем периоде.
      const perChild = new Map<string, { n: number; total: Prisma.Decimal; org: string }>();
      for (const c of locked.charges) {
        const diff = D(c.row.difference);
        if (diff.eq(0)) continue;
        const posted = await this.ops.postAdjustment(tx, {
          chargeId: c.row.chargeId,
          kind: 'PRICE_CHANGE',
          amount: diff,
          reason: `Изменение цены тарифа «${locked.tariff.name}» с ${ym(effectiveFrom)} (${money(
            locked.version.amount,
          )} ₸): ${reason}`,
          sourceKey: `price:${massId}:${c.row.chargeId}`,
          userId: user.id,
          client,
          auditAction: 'finance.price_change_adjustment',
          auditData: {
            massRecalcId: massId,
            priceVersionId: versionId,
            period: c.row.period,
          },
        });
        details.push({
          chargeId: c.row.chargeId,
          adjustmentId: posted.adjustment.id,
          childId: c.row.child.id,
          period: c.row.period,
          oldAmount: c.row.oldAmount,
          newAmount: c.row.newAmount,
          difference: c.row.difference,
        });
        const acc = perChild.get(c.row.child.id) ?? { n: 0, total: ZERO, org: c.organizationId };
        acc.n += 1;
        acc.total = acc.total.add(diff);
        perChild.set(c.row.child.id, acc);
      }
      // История каждого затронутого ребёнка: запись аудита по ребёнку.
      for (const [childId, acc] of perChild)
        await this.audit.record(
          {
            actorUserId: user.id,
            action: 'finance.price_change_applied',
            entityType: 'Child',
            entityId: childId,
            organizationId: acc.org,
            data: {
              massRecalcId: massId,
              tariffId,
              priceVersionId: versionId,
              previousPriceVersionId: previousVersion?.id ?? null,
              effectiveFrom,
              charges: acc.n,
              difference: money(acc.total),
              reason,
            },
            client,
          },
          tx,
        );
      const children = new Set([
        ...locked.candidates.map((c) => c.childId),
        ...locked.charges.map((c) => c.row.child.id),
      ]);
      const created = await tx.tariffMassRecalculation.create({
        data: {
          id: massId,
          tariffId,
          priceVersionId: versionId,
          effectiveFrom: asDate(effectiveFrom),
          reason,
          services: countServices(locked),
          children: children.size,
          details: details as Prisma.InputJsonValue,
          retroactive: retro,
          previousPriceVersionId: previousVersion?.id ?? null,
          adjustmentsTotal: retro ? adjustmentsTotalRaw : null,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.tariff_mass_recalc',
          entityType: 'Tariff',
          entityId: tariffId,
          data: {
            massRecalcId: created.id,
            priceVersionId: versionId,
            previousPriceVersionId: previousVersion?.id ?? null,
            effectiveFrom,
            retroactive: retro,
            adjustmentsTotal: retro ? money(adjustmentsTotalRaw) : null,
            reason,
            services: created.services,
            children: created.children,
          },
          client,
        },
        tx,
      );
      return created;
    });
    return this.view(row);
  }

  async history(ctx: AccessContext, tariffId: string): Promise<MassRecalcView[]> {
    if (!ctx.has(PERMISSIONS.TARIFFS_READ) && !ctx.has(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC))
      throw AppException.forbidden();
    // C6: тариф сетевой, счётчики услуг/детей и суммы — по всей сети. Пользователь области
    // «Сеть» видит всё; остальные — только пока в системе нет чужих для них организаций.
    const networkWide =
      ctx.scopeFilter(PERMISSIONS.TARIFFS_READ).kind === 'all' ||
      ctx.scopeFilter(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC).kind === 'all';
    if (!networkWide) {
      const own = new Set(
        await this.core.organizationsFor(
          ctx,
          ctx.has(PERMISSIONS.TARIFFS_READ)
            ? PERMISSIONS.TARIFFS_READ
            : PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC,
        ),
      );
      const foreign = await this.prisma.organization.count({
        where: { id: { notIn: [...own] } },
      });
      if (foreign > 0) throw AppException.forbidden();
    }
    const rows = await this.prisma.tariffMassRecalculation.findMany({
      where: { tariffId },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private assertAllowed(ctx: AccessContext, retroactive?: boolean) {
    // Справочник тарифов — уровня сети (как tariffs.manage): операция только с правом в области «Сеть».
    if (ctx.scopeFilter(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC).kind !== 'all')
      throw AppException.forbidden(
        'Массовый перерасчёт доступен только по отдельному праву в области «Сеть»',
      );
    // Задним числом (Замечания 1.2): отдельное право, выдаётся руководству.
    if (retroactive && ctx.scopeFilter(PERMISSIONS.FINANCE_PRICE_RETROACTIVE).kind !== 'all')
      throw AppException.forbidden('Изменение цены задним числом — только по отдельному праву');
  }

  private async collect(
    db: Db,
    tariffId: string,
    dto: MassRecalcDto,
    override: PriceVersionRow | null = null,
  ) {
    const retro = Boolean(dto.retroactive);
    const tariff = await db.tariff.findUnique({ where: { id: tariffId } });
    if (!tariff) throw AppException.notFound('Тариф не найден');
    const date = effectiveOf(dto);
    let version: PriceVersionRow | null;
    if (retro && !override) {
      // Предпросмотр: новая цена — версия в памяти, без записи в БД.
      const pr = dto.price as RetroPriceInput;
      let amount: Prisma.Decimal;
      try {
        amount = D(pr.amount);
      } catch {
        throw AppException.validation([{ field: 'price.amount', messages: ['Некорректная цена'] }]);
      }
      if (amount.lte(0))
        throw AppException.validation([{ field: 'price.amount', messages: ['Цена больше нуля'] }]);
      version = {
        id: randomUUID(),
        tariffId,
        amount,
        surchargeAmount: pr.surchargeAmount ? D(pr.surchargeAmount) : null,
        currency: 'KZT',
        effectiveFrom: asDate(date),
        scope: pr.scope,
        city: pr.scope === 'CITY' ? (pr.city ?? null) : null,
        coachCategoryId: pr.coachCategoryId ?? null,
        comment: pr.comment ?? null,
        createdById: null,
        createdAt: new Date(),
        branches:
          pr.scope === 'BRANCHES' ? (pr.branchIds ?? []).map((branchId) => ({ branchId })) : [],
      } as PriceVersionRow;
    } else if (override) version = override;
    else
      version = await db.tariffPriceVersion.findUnique({
        where: { id: dto.priceVersionId ?? '' },
        include: { branches: { select: { branchId: true } } },
      });
    if (!version || version.tariffId !== tariffId)
      throw AppException.badRequest('Версия цены не относится к тарифу');
    const firstDay = /^\d{4}-\d{2}-01$/.test(date);
    if (retro) {
      // Только 1-е число текущего или прошлого месяца.
      if (!firstDay || date > currentMonth())
        throw AppException.validation([
          {
            field: 'effectiveFrom',
            messages: ['Задним числом — первое число текущего или прошлого месяца'],
          },
        ]);
    } else if (!firstDay || date < nextMonth(currentMonth()))
      // Без изменения прошлых и текущего месяца: только с первого числа будущего месяца.
      throw AppException.validation([
        {
          field: 'effectiveFrom',
          messages: [
            'Дата применения — первое число будущего месяца (прошлые месяцы не пересчитываются)',
          ],
        },
      ]);
    if (dateOnly(version.effectiveFrom) > date)
      throw AppException.validation([
        { field: 'effectiveFrom', messages: ['Версия цены ещё не действует на выбранную дату'] },
      ]);
    const branches = await db.branch.findMany({ select: { id: true, name: true, city: true } });
    const bm = new Map(branches.map((b) => [b.id, b]));
    const applies = (branch: { id: string; city: string | null }) =>
      version.scope === 'NETWORK' ||
      (version.scope === 'CITY' && branch.city !== null && branch.city === version.city) ||
      (version.scope === 'BRANCHES' && version.branches.some((b) => b.branchId === branch.id));
    // Задним числом: новая цена применяется там, где по правилам выбора цены (область → дата) она
    // побеждает среди всех версий тарифа (ADR-020), с учётом категории тренера.
    const existing = retro
      ? await db.tariffPriceVersion.findMany({
          where: { tariffId, id: { not: version.id } },
          include: { branches: { select: { branchId: true } } },
        })
      : [];
    const toCandidate = (v: PriceVersionRow) => ({
      id: v.id,
      amount: v.amount,
      surchargeAmount: v.surchargeAmount,
      effectiveFrom: dateOnly(v.effectiveFrom),
      scope: v.scope,
      city: v.city,
      branchIds: v.branches.map((b) => b.branchId),
      createdAt: v.createdAt,
      coachCategoryId: v.coachCategoryId,
    });
    const allVersions = [...existing.map(toCandidate), toCandidate(version)];
    const versionId = version.id;
    const selects = (
      branch: { id: string; city: string | null },
      coachCategoryId: string | null,
      at: string,
    ) => {
      try {
        const vs = versionsForCoachCategory(
          allVersions,
          tariff.priceByCoachCategory,
          coachCategoryId,
        );
        return selectPriceVersion(vs, branch, at)?.id === versionId;
      } catch {
        return false;
      }
    };

    const services = await db.childService.findMany({
      where: { tariffId, status: 'ACTIVE' },
      select: {
        id: true,
        childId: true,
        category: true,
        child: { select: { lastName: true, firstName: true, middleName: true } },
        coach: { select: { categoryId: true } },
        conditions: { where: { validTo: null }, include: { slots: true } },
      },
    });
    const candidates: Candidate[] = [];
    const skipped: { serviceId: string; reason: string }[] = [];
    // Начало новой версии условий: задним числом — с текущего месяца (или со следующего, если
    // действующие условия начались в текущем месяце): историю условий не переписываем.
    const cur = currentMonth();
    for (const s of services) {
      const condition = s.conditions[0];
      if (!condition) continue;
      const branch = bm.get(condition.branchId)!;
      if (condition.tariffId !== tariffId) continue;
      const validFrom = dateOnly(condition.validFrom);
      let newFrom = date;
      if (retro) newFrom = validFrom < cur ? cur : nextMonth(cur);
      else if (validFrom > date) {
        skipped.push({
          serviceId: s.id,
          reason: 'Есть условия, вступающие в силу позже выбранной даты',
        });
        continue;
      }
      if (retro ? !selects(branch, s.coach?.categoryId ?? null, cur) : !applies(branch)) {
        skipped.push({
          serviceId: s.id,
          reason: `Версия цены не действует в филиале «${branch.name}»`,
        });
        continue;
      }
      if (!retro && version.coachCategoryId && version.coachCategoryId !== s.coach?.categoryId) {
        skipped.push({ serviceId: s.id, reason: 'Другая категория тренера' });
        continue;
      }
      if (condition.priceVersionId === version.id) {
        skipped.push({ serviceId: s.id, reason: 'Уже по этой версии цены' });
        continue;
      }
      let computed: ReturnType<typeof priceFor>;
      try {
        computed = priceFor(s.category, condition, version);
      } catch (error) {
        skipped.push({ serviceId: s.id, reason: (error as Error).message });
        continue;
      }
      candidates.push({
        serviceId: s.id,
        category: s.category,
        childId: s.childId,
        childName: fullName(s.child),
        branch: { id: branch.id, name: branch.name },
        condition,
        newBase: version.amount,
        newSurcharge: computed.surcharge,
        price: computed.price,
        newFrom,
      });
    }

    const charges: { row: MassRecalcChargeRow; organizationId: string }[] = [];
    const skippedCharges: { chargeId: string; number: string; reason: string }[] = [];
    if (retro)
      await this.collectCharges(db, tariffId, version, date, selects, charges, skippedCharges);
    return { tariff, version, candidates, skipped, charges, skippedCharges };
  }

  /** Начисления текущего и прошлых месяцев (с даты изменения), пересчитанные по новой цене. */
  private async collectCharges(
    db: Db,
    tariffId: string,
    version: PriceVersionRow,
    date: string,
    selects: (
      b: { id: string; city: string | null },
      coachCategoryId: string | null,
      at: string,
    ) => boolean,
    out: { row: MassRecalcChargeRow; organizationId: string }[],
    skippedCharges: { chargeId: string; number: string; reason: string }[],
  ) {
    const rows = await db.charge.findMany({
      where: {
        tariffId,
        kind: { in: ['MONTHLY', 'ONE_TIME'] },
        period: { gte: asDate(date), lte: asDate(currentMonth()) },
      },
      include: {
        child: { select: { id: true, lastName: true, firstName: true, middleName: true } },
        branch: { select: { id: true, name: true, city: true } },
        condition: { include: { slots: true } },
        service: { select: { coach: { select: { categoryId: true } } } },
        priceVersion: { select: { effectiveFrom: true } },
        adjustments: { select: { amount: true, kind: true } },
        allocations: { where: { revokedAt: null }, select: { amount: true } },
      },
      orderBy: [{ period: 'asc' }, { number: 'asc' }],
    });
    for (const c of rows) {
      const skip = (reason: string) =>
        skippedCharges.push({ chargeId: c.id, number: c.number, reason });
      if (!c.condition || !c.serviceId) continue;
      // Новая цена применяется к начислению, если для его месяца она — действующая по правилам выбора.
      if (!selects(c.branch, c.service?.coach?.categoryId ?? null, dateOnly(c.period))) continue;
      const calc = c.calculation as unknown as ChargeCalculation;
      if (calc.mode === 'TRANSFER' || calc.mode === 'MANUAL') {
        skip('Начисление с переводом или ручное — пересчитайте корректировкой вручную');
        continue;
      }
      let computed: ReturnType<typeof priceFor>;
      try {
        computed = priceFor(c.category, c.condition, version);
      } catch (error) {
        skip((error as Error).message);
        continue;
      }
      let newAmount: Prisma.Decimal;
      if (c.kind === 'ONE_TIME') newAmount = computed.price.parentAmount;
      else {
        const billing = conditionForBilling(c.category, {
          ...c.condition,
          basePrice: version.amount,
          surchargeAmount: computed.price.surchargeAmount,
          discountAmount: computed.price.discountAmount,
          finalPrice: computed.price.finalPrice,
          parentAmount: computed.price.parentAmount,
          voucherFundingAmount: computed.price.voucherFundingAmount,
        } as never);
        try {
          newAmount = computeMonthlyCharge(dateOnly(c.period), calc.from, billing).amount;
        } catch (error) {
          skip((error as Error).message);
          continue;
        }
      }
      const priceAdj = c.adjustments
        .filter((a) => a.kind === 'PRICE_CHANGE')
        .reduce((a, x) => a.add(x.amount), ZERO);
      const oldAmount = c.amount.add(priceAdj);
      const oldNet = c.amount.add(c.adjustments.reduce((a, x) => a.add(x.amount), ZERO));
      let diff = newAmount.sub(oldAmount);
      let note: string | null = null;
      if (oldNet.add(diff).lt(0)) {
        diff = oldNet.neg();
        note = 'Итог начисления не может быть отрицательным — разница ограничена';
      }
      if (diff.eq(0)) continue;
      const paid = c.allocations.reduce((a, x) => a.add(x.amount), ZERO);
      out.push({
        organizationId: c.organizationId,
        row: {
          chargeId: c.id,
          number: c.number,
          period: ym(c.period),
          serviceId: c.serviceId,
          child: { id: c.child.id, fullName: fullName(c.child) },
          branch: { id: c.branch.id, name: c.branch.name },
          oldAmount: money(oldAmount),
          oldNet: money(oldNet),
          newAmount: money(newAmount),
          difference: money(diff),
          newNet: money(oldNet.add(diff)),
          paid: money(paid),
          note,
        },
      });
    }
  }

  private async view(r: {
    id: string;
    tariffId: string;
    priceVersionId: string;
    previousPriceVersionId: string | null;
    effectiveFrom: Date;
    reason: string;
    services: number;
    children: number;
    retroactive: boolean;
    adjustmentsTotal: Prisma.Decimal | null;
    createdById: string | null;
    createdAt: Date;
  }): Promise<MassRecalcView> {
    const author = r.createdById
      ? await this.prisma.user.findUnique({ where: { id: r.createdById }, ...person })
      : null;
    return {
      id: r.id,
      tariffId: r.tariffId,
      priceVersionId: r.priceVersionId,
      previousPriceVersionId: r.previousPriceVersionId,
      effectiveFrom: dateOnly(r.effectiveFrom),
      reason: r.reason,
      services: r.services,
      children: r.children,
      retroactive: r.retroactive,
      adjustmentsTotal: r.adjustmentsTotal ? money(r.adjustmentsTotal) : null,
      author,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
