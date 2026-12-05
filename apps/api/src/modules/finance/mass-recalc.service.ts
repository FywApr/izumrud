import { Injectable } from '@nestjs/common';
import { PERMISSIONS, type MassRecalcPreview, type MassRecalcView } from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { fullName } from '../children-parents/shared/normalize.js';
import { computePrice } from '../enrollments-services/domain/enrollment-rules.js';
import { addDays, nextMonth } from './domain/billing.js';
import { money } from './domain/money.js';
import { FinanceCore, asDate, currentMonth, dateOnly, person } from './finance-core.js';

interface Candidate {
  serviceId: string;
  childId: string;
  childName: string;
  branch: { id: string; name: string };
  condition: Prisma.ChildServiceConditionGetPayload<{ include: { slots: true } }>;
  newBase: Prisma.Decimal;
  newSurcharge: Prisma.Decimal | null;
  price: ReturnType<typeof computePrice>;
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
  ) {}

  async preview(
    ctx: AccessContext,
    tariffId: string,
    dto: { priceVersionId: string; effectiveFrom: string },
  ): Promise<MassRecalcPreview> {
    this.assertAllowed(ctx);
    const { tariff, version, candidates, skipped } = await this.collect(ctx, tariffId, dto);
    return {
      tariff: { id: tariff.id, name: tariff.name },
      priceVersion: {
        id: version.id,
        amount: money(version.amount),
        effectiveFrom: dateOnly(version.effectiveFrom),
        scope: version.scope,
      },
      effectiveFrom: dto.effectiveFrom,
      services: candidates.length,
      children: new Set(candidates.map((c) => c.childId)).size,
      rows: candidates.map((c) => ({
        serviceId: c.serviceId,
        child: { id: c.childId, fullName: c.childName },
        branch: c.branch,
        oldPrice: money(c.condition.basePrice),
        newPrice: money(c.newBase),
        oldFinal: money(c.condition.finalPrice),
        newFinal: money(c.price.finalPrice),
      })),
      skipped,
    };
  }

  async apply(
    ctx: AccessContext,
    user: RequestUser,
    tariffId: string,
    dto: {
      priceVersionId: string;
      effectiveFrom: string;
      reason: string;
      requestKey: string;
      expectedServices: number;
    },
    client: ClientInfo,
  ): Promise<MassRecalcView> {
    this.assertAllowed(ctx);
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([
        { field: 'reason', messages: ['Укажите основание (решение руководства)'] },
      ]);
    const repeat = await this.prisma.tariffMassRecalculation.findUnique({
      where: { requestKey: dto.requestKey },
    });
    if (repeat) return this.view(repeat);
    const { candidates } = await this.collect(ctx, tariffId, dto);
    if (candidates.length !== dto.expectedServices)
      throw AppException.conflict(
        'Состав затронутых услуг изменился после предварительного расчёта. Повторите расчёт.',
      );
    if (!candidates.length) throw AppException.conflict('Нет действующих привязок для перерасчёта');
    const row = await this.prisma.$transaction(async (tx) => {
      const details: Record<string, unknown>[] = [];
      for (const childId of [...new Set(candidates.map((c) => c.childId))].sort())
        await this.core.lockChild(tx, childId);
      for (const c of candidates) {
        const fresh = await tx.childServiceCondition.findUnique({
          where: { id: c.condition.id },
          select: { validTo: true },
        });
        if (!fresh || fresh.validTo)
          throw AppException.conflict('Условия услуги изменились. Повторите расчёт.');
        await tx.childServiceCondition.update({
          where: { id: c.condition.id },
          data: { validTo: asDate(addDays(dto.effectiveFrom, -1)) },
        });
        const k = c.condition;
        const next = await tx.childServiceCondition.create({
          data: {
            serviceId: k.serviceId,
            version: k.version + 1,
            kind: 'CONDITIONS_CHANGED',
            validFrom: asDate(dto.effectiveFrom),
            branchId: k.branchId,
            groupId: k.groupId,
            coachId: k.coachId,
            tariffId: k.tariffId,
            priceVersionId: dto.priceVersionId,
            tariffSnapshot: k.tariffSnapshot as Prisma.InputJsonValue,
            durationMonths: k.durationMonths,
            basePrice: c.newBase,
            discountType: k.discountType,
            discountPercent: k.discountPercent,
            discountAmount: c.price.discountAmount,
            discountValidUntil: k.discountValidUntil,
            discountRelativeChildId: k.discountRelativeChildId,
            discountReason: k.discountReason,
            surchargeAmount: c.price.surchargeAmount,
            finalPrice: c.price.finalPrice,
            voucherFundingAmount: c.price.voucherFundingAmount,
            parentAmount: c.price.parentAmount,
            currency: k.currency,
            reason: `Массовый перерасчёт: ${reason}`,
            createdById: user.id,
            slots: {
              create: k.slots.map((s) => ({
                slotId: s.slotId,
                dayOfWeek: s.dayOfWeek,
                startMinute: s.startMinute,
                endMinute: s.endMinute,
              })),
            },
          },
        });
        details.push({
          serviceId: c.serviceId,
          childId: c.childId,
          fromConditionId: k.id,
          toConditionId: next.id,
          oldFinal: money(k.finalPrice),
          newFinal: money(c.price.finalPrice),
        });
      }
      const created = await tx.tariffMassRecalculation.create({
        data: {
          tariffId,
          priceVersionId: dto.priceVersionId,
          effectiveFrom: asDate(dto.effectiveFrom),
          reason,
          services: candidates.length,
          children: new Set(candidates.map((c) => c.childId)).size,
          details: details as Prisma.InputJsonValue,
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
            priceVersionId: dto.priceVersionId,
            effectiveFrom: dto.effectiveFrom,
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
    const rows = await this.prisma.tariffMassRecalculation.findMany({
      where: { tariffId },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private assertAllowed(ctx: AccessContext) {
    // Справочник тарифов — уровня сети (как tariffs.manage): операция только с правом в области «Сеть».
    if (ctx.scopeFilter(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC).kind !== 'all')
      throw AppException.forbidden(
        'Массовый перерасчёт доступен только по отдельному праву в области «Сеть»',
      );
  }

  private async collect(
    ctx: AccessContext,
    tariffId: string,
    dto: { priceVersionId: string; effectiveFrom: string },
  ) {
    void ctx;
    const tariff = await this.prisma.tariff.findUnique({ where: { id: tariffId } });
    if (!tariff) throw AppException.notFound('Тариф не найден');
    const version = await this.prisma.tariffPriceVersion.findUnique({
      where: { id: dto.priceVersionId },
      include: { branches: { select: { branchId: true } } },
    });
    if (!version || version.tariffId !== tariffId)
      throw AppException.badRequest('Версия цены не относится к тарифу');
    const date = dto.effectiveFrom;
    // Без изменения прошлых и текущего месяца: только с первого числа будущего месяца.
    if (!/^\d{4}-\d{2}-01$/.test(date) || date < nextMonth(currentMonth()))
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
    const services = await this.prisma.childService.findMany({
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
    const branches = await this.prisma.branch.findMany({
      select: { id: true, name: true, city: true },
    });
    const bm = new Map(branches.map((b) => [b.id, b]));
    const candidates: Candidate[] = [];
    const skipped: { serviceId: string; reason: string }[] = [];
    for (const s of services) {
      const condition = s.conditions[0];
      if (!condition) continue;
      const branch = bm.get(condition.branchId)!;
      if (condition.tariffId !== tariffId) continue;
      if (dateOnly(condition.validFrom) > date) {
        skipped.push({
          serviceId: s.id,
          reason: 'Есть условия, вступающие в силу позже выбранной даты',
        });
        continue;
      }
      const applies =
        version.scope === 'NETWORK' ||
        (version.scope === 'CITY' && branch.city !== null && branch.city === version.city) ||
        (version.scope === 'BRANCHES' && version.branches.some((b) => b.branchId === branch.id));
      if (!applies) {
        skipped.push({
          serviceId: s.id,
          reason: `Версия цены не действует в филиале «${branch.name}»`,
        });
        continue;
      }
      if (version.coachCategoryId && version.coachCategoryId !== s.coach?.categoryId) {
        skipped.push({ serviceId: s.id, reason: 'Другая категория тренера' });
        continue;
      }
      if (condition.priceVersionId === version.id) {
        skipped.push({ serviceId: s.id, reason: 'Уже по этой версии цены' });
        continue;
      }
      const surcharge =
        s.category === 'VOUCHER_WITH_SURCHARGE'
          ? (version.surchargeAmount ?? condition.surchargeAmount)
          : null;
      const price = computePrice(s.category, version.amount, surcharge, condition.discountPercent);
      candidates.push({
        serviceId: s.id,
        childId: s.childId,
        childName: fullName(s.child),
        branch: { id: branch.id, name: branch.name },
        condition,
        newBase: version.amount,
        newSurcharge: surcharge,
        price,
      });
    }
    return { tariff, version, candidates, skipped };
  }

  private async view(r: {
    id: string;
    tariffId: string;
    priceVersionId: string;
    effectiveFrom: Date;
    reason: string;
    services: number;
    children: number;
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
      effectiveFrom: dateOnly(r.effectiveFrom),
      reason: r.reason,
      services: r.services,
      children: r.children,
      author,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
