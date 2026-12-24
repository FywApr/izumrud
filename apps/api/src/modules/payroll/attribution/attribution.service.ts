import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type AttributionCoachReport,
  type AttributionCoachSummary,
  type AttributionListResponse,
  type AttributionReconciliation,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { monthEnd, segmentMonthlyPrice } from '../../finance/domain/billing.js';
import { D, ZERO, money } from '../../finance/domain/money.js';
import {
  attribute,
  type AttributionCharge,
  type AttributionResult,
  type CoachInterval,
  type TransferChainPart,
} from '../domain/attribution.js';

const P = PERMISSIONS;
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const fullName = (c: { lastName: string; firstName: string; middleName: string | null }) =>
  [c.lastName, c.firstName, c.middleName].filter(Boolean).join(' ');

interface Scope {
  organizationId: string;
  /** null — вся организация. */
  branchIds: string[] | null;
}

const CHARGE_SELECT = {
  id: true,
  number: true,
  childId: true,
  serviceId: true,
  period: true,
  category: true,
  amount: true,
  createdAt: true,
  calculation: true,
  trialBooking: { select: { coachId: true } },
  trialBookingId: true,
  tariff: { select: { name: true } },
  adjustments: { select: { amount: true, createdAt: true } },
  condition: { select: { groupId: true, coachId: true } },
  conditionId: true,
  service: { select: { coachId: true } },
  child: { select: { lastName: true, firstName: true, middleName: true } },
} satisfies Prisma.ChargeSelect;

const TRANSFER_CONDITION_SELECT = {
  id: true,
  groupId: true,
  coachId: true,
  paymentType: true,
  parentAmount: true,
  surchargeAmount: true,
  slots: { select: { dayOfWeek: true } },
} satisfies Prisma.ChildServiceConditionSelect;

type ChargeRow = Prisma.ChargeGetPayload<{ select: typeof CHARGE_SELECT }>;

/**
 * Атрибуция оплат тренеру (ТЗ 2.3.10): только чтение, ставки не применяются, деньги не проводятся.
 * Область: payroll.attribution.read — по назначениям доступа (сеть/организация/филиал);
 * payroll.attribution.read.own — только собственные данные тренера (coaches.user_id).
 * Чужой/недоступный тренер → 404 (существование не раскрывается).
 */
@Injectable()
export class AttributionService {
  constructor(private readonly prisma: PrismaService) {}

  private monthOf(raw?: string): string {
    const m = raw ?? new Date().toISOString().slice(0, 7);
    return `${m}-01`;
  }
  private cutoffOf(raw?: string): Date {
    const c = raw ? new Date(raw) : new Date();
    if (Number.isNaN(c.getTime()))
      throw AppException.validation([{ field: 'cutoff', messages: ['Неверная дата'] }]);
    return c;
  }

  /** Область данных для управленческого чтения (organization + филиалы). */
  private async managementScope(
    ctx: AccessContext,
    organizationId: string | undefined,
    branchId: string | undefined,
  ): Promise<Scope> {
    const f = ctx.scopeFilter(P.PAYROLL_ATTRIBUTION_READ);
    if (f.kind === 'none') throw AppException.forbidden();
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      P.PAYROLL_ATTRIBUTION_READ,
      organizationId,
    );
    if (
      !ctx.canAccessAny(P.PAYROLL_ATTRIBUTION_READ, orgId, f.kind === 'scoped' ? f.branchIds : [])
    )
      throw AppException.notFound('Данные не найдены');
    let branchIds: string[] | null = null;
    if (f.kind === 'scoped' && !f.organizationIds.includes(orgId)) branchIds = f.branchIds;
    if (branchId) {
      if (branchIds && !branchIds.includes(branchId))
        throw AppException.notFound('Филиал не найден');
      const b = await this.prisma.branch.findFirst({
        where: { id: branchId, organizationId: orgId },
        select: { id: true },
      });
      if (!b) throw AppException.notFound('Филиал не найден');
      branchIds = [branchId];
    }
    return { organizationId: orgId, branchIds };
  }

  private chargeWhere(scope: Scope, period: string, coachFilter?: string): Prisma.ChargeWhereInput {
    const where: Prisma.ChargeWhereInput = {
      organizationId: scope.organizationId,
      period: asDate(period),
      ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
    };
    if (!coachFilter) return where;
    // Предфильтр кандидатов тренера; точное определение — доменная функция.
    return {
      AND: [
        where,
        {
          OR: [
            { condition: { coachId: coachFilter } },
            { service: { coachId: coachFilter } },
            { trialBooking: { coachId: coachFilter } },
            { condition: { group: { coachHistory: { some: { coachId: coachFilter } } } } },
            { condition: { group: { coachId: coachFilter } } },
            { calculation: { path: ['mode'], equals: 'TRANSFER' } },
          ],
        },
      ],
    };
  }

  /**
   * Расчёт атрибуции по начислениям `where` на момент `cutoff`. Публичный: тот же расчёт использует
   * движок зарплаты (B8) — одна реализация правила; `db` позволяет выполнять его в транзакции запуска.
   */
  async compute(
    where: Prisma.ChargeWhereInput,
    cutoff: Date,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const rows = await db.charge.findMany({ where, select: CHARGE_SELECT });
    const groupIds = [
      ...new Set(rows.map((r) => r.condition?.groupId).filter(Boolean)),
    ] as string[];
    // З3: переводы услуг внутри месяцев начислений (версии условий старой/новой группы).
    const serviceIds = [...new Set(rows.map((r) => r.serviceId).filter(Boolean))] as string[];
    const periods = rows.map((r) => dateOnly(r.period)).sort();
    const transferRows =
      serviceIds.length && periods.length
        ? await db.serviceTransfer.findMany({
            where: {
              serviceId: { in: serviceIds },
              transferDate: { gte: asDate(periods[0]!), lte: asDate(monthEnd(periods.at(-1)!)) },
            },
            select: {
              serviceId: true,
              transferDate: true,
              fromCondition: { select: TRANSFER_CONDITION_SELECT },
              toCondition: { select: TRANSFER_CONDITION_SELECT },
            },
            orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }],
          })
        : [];
    const transferGroupIds = new Set<string>();
    for (const t of transferRows)
      for (const c of [t.fromCondition, t.toCondition])
        if (c.groupId) transferGroupIds.add(c.groupId);
    const allGroupIds = [...new Set([...groupIds, ...transferGroupIds])];
    const history = allGroupIds.length
      ? await db.groupCoachAssignment.findMany({
          where: { groupId: { in: allGroupIds } },
          select: { groupId: true, coachId: true, validFrom: true, validTo: true, uncertain: true },
          orderBy: { validFrom: 'asc' },
        })
      : [];
    const byGroup = new Map<string, CoachInterval[]>();
    const uncertainGroups = new Set<string>();
    for (const h of history) {
      const list = byGroup.get(h.groupId) ?? [];
      list.push({
        coachId: h.coachId,
        from: dateOnly(h.validFrom),
        to: h.validTo ? dateOnly(h.validTo) : null,
      });
      byGroup.set(h.groupId, list);
      if (h.uncertain) uncertainGroups.add(h.groupId);
    }
    const charges: AttributionCharge[] = rows.map((r) => {
      const c = this.toCharge(r, byGroup);
      const chain = this.transferChain(r, transferRows, byGroup);
      return chain ? { ...c, transferChain: chain } : c;
    });
    const allocRows = rows.length
      ? await db.paymentAllocation.findMany({
          where: { chargeId: { in: rows.map((r) => r.id) }, createdAt: { lte: cutoff } },
          select: {
            id: true,
            chargeId: true,
            amount: true,
            source: true,
            createdAt: true,
            revokedAt: true,
          },
        })
      : [];
    const result = attribute({
      charges,
      allocations: allocRows.map((a) => ({ ...a, amount: a.amount })),
      cutoff,
    });
    return { rows, result, uncertainGroups };
  }

  /** Цепочка версий условий месяца начисления по переводам услуги (З3); null — переводов в месяце нет. */
  private transferChain(
    r: ChargeRow,
    transfers: readonly {
      serviceId: string;
      transferDate: Date;
      fromCondition: Prisma.ChildServiceConditionGetPayload<{
        select: typeof TRANSFER_CONDITION_SELECT;
      }>;
      toCondition: Prisma.ChildServiceConditionGetPayload<{
        select: typeof TRANSFER_CONDITION_SELECT;
      }>;
    }[],
    byGroup: Map<string, CoachInterval[]>,
  ): TransferChainPart[] | null {
    if (!r.serviceId) return null;
    const start = dateOnly(r.period);
    const end = monthEnd(start);
    const inMonth = transfers.filter(
      (t) =>
        t.serviceId === r.serviceId &&
        dateOnly(t.transferDate) >= start &&
        dateOnly(t.transferDate) <= end,
    );
    if (inMonth.length === 0) return null;
    const part = (
      c: (typeof inMonth)[number]['fromCondition'],
      validFrom: string | null,
    ): TransferChainPart => ({
      validFrom,
      groupId: c.groupId,
      coachId: c.coachId,
      weekdays: [...new Set(c.slots.map((x) => x.dayOfWeek))].sort((a, b) => a - b),
      monthlyPrice: segmentMonthlyPrice({
        category: r.category,
        paymentType: c.paymentType,
        parentAmount: c.parentAmount,
        surchargeAmount: c.surchargeAmount,
      }),
      history: c.groupId ? (byGroup.get(c.groupId) ?? []) : [],
    });
    return [
      part(inMonth[0]!.fromCondition, null),
      ...inMonth.map((t) => part(t.toCondition, dateOnly(t.transferDate))),
    ];
  }

  private toCharge(r: ChargeRow, byGroup: Map<string, CoachInterval[]>): AttributionCharge {
    const calc = (r.calculation ?? null) as AttributionCharge['calculation'];
    return {
      id: r.id,
      childId: r.childId,
      serviceId: r.serviceId,
      period: dateOnly(r.period),
      category: r.category,
      amount: r.amount,
      adjustments: r.adjustments,
      createdAt: r.createdAt,
      isTrial: r.trialBookingId !== null,
      trialCoachId: r.trialBooking?.coachId ?? null,
      conditionGroupId: r.condition?.groupId ?? null,
      conditionCoachId: r.condition?.coachId ?? null,
      serviceCoachId: r.service?.coachId ?? null,
      groupHistory: r.condition?.groupId ? (byGroup.get(r.condition.groupId) ?? []) : [],
      calculation: calc,
    };
  }

  private summary(
    coach: {
      id: string;
      fullName: string;
      branches?: { branch: { id: string; name: string } }[];
    },
    res: AttributionResult,
  ): AttributionCoachSummary {
    const expected = res.expectedByCoach.get(coach.id) ?? ZERO;
    const actual = res.actualByCoach.get(coach.id) ?? ZERO;
    const fromBalance = res.lines
      .filter((l) => l.coachId === coach.id && l.allocationSource === 'BALANCE')
      .reduce((a, l) => a.add(l.amount), ZERO);
    return {
      coachId: coach.id,
      coachName: coach.fullName,
      expected: money(expected),
      actual: money(actual),
      difference: money(expected.sub(actual)),
      actualFromBalance: money(fromBalance),
      unpaidChildren: new Set(
        res.breakdown.filter((b) => b.coachId === coach.id && b.debt.gt(0)).map((b) => b.childId),
      ).size,
      branches: (coach.branches ?? [])
        .map((b) => ({ id: b.branch.id, name: b.branch.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    };
  }

  /** Доступ к одному тренеру: управленческий (по области) либо собственный. Иначе 404/403. */
  private async resolveCoach(ctx: AccessContext, coachId: string | 'me') {
    const own = ctx.has(P.PAYROLL_ATTRIBUTION_READ_OWN);
    const mgmt = ctx.has(P.PAYROLL_ATTRIBUTION_READ);
    if (!own && !mgmt) throw AppException.forbidden();
    const select = {
      id: true,
      organizationId: true,
      fullName: true,
      userId: true,
      branches: { select: { branchId: true, branch: { select: { id: true, name: true } } } },
    } satisfies Prisma.CoachSelect;
    if (coachId === 'me') {
      if (!own) throw AppException.forbidden();
      const mine = await this.prisma.coach.findFirst({ where: { userId: ctx.userId }, select });
      if (!mine) throw AppException.notFound('Профиль тренера не найден');
      return { coach: mine, ownView: true };
    }
    const coach = await this.prisma.coach.findUnique({ where: { id: coachId }, select });
    if (!coach) throw AppException.notFound('Тренер не найден');
    if (own && coach.userId === ctx.userId) return { coach, ownView: true };
    if (
      !mgmt ||
      !ctx.canAccessAny(
        P.PAYROLL_ATTRIBUTION_READ,
        coach.organizationId,
        coach.branches.map((b) => b.branchId),
      )
    )
      throw AppException.notFound('Тренер не найден');
    return { coach, ownView: false };
  }

  async coachReport(
    ctx: AccessContext,
    coachId: string | 'me',
    monthRaw?: string,
    cutoffRaw?: string,
  ): Promise<AttributionCoachReport> {
    const { coach, ownView } = await this.resolveCoach(ctx, coachId);
    const period = this.monthOf(monthRaw);
    const cutoff = this.cutoffOf(cutoffRaw);
    // Собственные данные — вся организация тренера; управленческое чтение — по области.
    let branchIds: string[] | null = null;
    if (!ownView) {
      const f = ctx.scopeFilter(P.PAYROLL_ATTRIBUTION_READ);
      if (f.kind === 'scoped' && !f.organizationIds.includes(coach.organizationId))
        branchIds = f.branchIds;
    }
    const scope: Scope = { organizationId: coach.organizationId, branchIds };
    const { rows, result } = await this.compute(this.chargeWhere(scope, period, coach.id), cutoff);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const children = result.breakdown
      .filter((b) => b.coachId === coach.id && b.debt.gt(0))
      .map((b) => {
        const r = byId.get(b.chargeId)!;
        return {
          chargeId: b.chargeId,
          chargeNumber: r.number,
          childId: b.childId,
          childName: fullName(r.child),
          serviceId: b.serviceId,
          serviceName: r.tariff.name,
          chargePeriod: b.chargePeriod,
          charged: money(b.expected),
          paid: money(b.paid),
          debt: money(b.debt),
        };
      })
      .sort((a, b) => a.childName.localeCompare(b.childName, 'ru'));
    return {
      month: period.slice(0, 7),
      cutoff: cutoff.toISOString(),
      summary: this.summary(coach, result),
      children,
    };
  }

  async list(
    ctx: AccessContext,
    q: { month?: string; cutoff?: string; branchId?: string; organizationId?: string },
  ): Promise<AttributionListResponse> {
    if (!ctx.has(P.PAYROLL_ATTRIBUTION_READ)) throw AppException.forbidden();
    const scope = await this.managementScope(ctx, q.organizationId, q.branchId);
    const period = this.monthOf(q.month);
    const cutoff = this.cutoffOf(q.cutoff);
    const { result } = await this.compute(this.chargeWhere(scope, period), cutoff);
    const ids = [...new Set([...result.expectedByCoach.keys(), ...result.actualByCoach.keys()])];
    const coaches = await this.prisma.coach.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        fullName: true,
        branches: { select: { branch: { select: { id: true, name: true } } } },
      },
    });
    return {
      month: period.slice(0, 7),
      cutoff: cutoff.toISOString(),
      coaches: coaches
        .map((c) => this.summary(c, result))
        .sort((a, b) => a.coachName.localeCompare(b.coachName, 'ru')),
    };
  }

  async reconciliation(
    ctx: AccessContext,
    q: { month?: string; cutoff?: string; branchId?: string; organizationId?: string },
  ): Promise<AttributionReconciliation> {
    if (!ctx.has(P.PAYROLL_ATTRIBUTION_READ)) throw AppException.forbidden();
    const scope = await this.managementScope(ctx, q.organizationId, q.branchId);
    const period = this.monthOf(q.month);
    const cutoff = this.cutoffOf(q.cutoff);
    const where = this.chargeWhere(scope, period);
    const { rows, result, uncertainGroups } = await this.compute(where, cutoff);
    // Независимая сумма активных распределений на cutoff (SQL-агрегат, а не доменная функция).
    const agg = await this.prisma.paymentAllocation.aggregate({
      where: {
        charge: where,
        createdAt: { lte: cutoff },
        OR: [{ revokedAt: null }, { revokedAt: { gt: cutoff } }],
      },
      _sum: { amount: true },
    });
    const allocationsTotal = D(agg._sum.amount);
    const t = result.totals;
    const refunds = await this.prisma.refund.aggregate({
      where: {
        organizationId: scope.organizationId,
        status: 'DONE',
        completedAt: { gte: asDate(period), lt: asDate(nextMonth(period)) },
        ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
      },
      _sum: { amount: true },
    });
    const numbers = new Map(rows.map((r) => [r.id, r.number]));
    return {
      month: period.slice(0, 7),
      cutoff: cutoff.toISOString(),
      allocationsTotal: money(allocationsTotal),
      attributed: money(t.attributed),
      unattributable: money(t.unattributable),
      excludedTrial: money(t.excludedTrial),
      allocationsDelta: money(
        allocationsTotal.sub(t.attributed).sub(t.unattributable).sub(t.excludedTrial),
      ),
      expectedNet: money(t.expectedNet),
      expectedAttributed: money(t.expectedAttributed),
      expectedUnattributable: money(t.expectedUnattributable),
      expectedExcludedTrial: money(t.expectedExcludedTrial),
      attributedFromBalance: money(t.attributedFromBalance),
      refundsDoneInfo: money(D(refunds._sum.amount)),
      uncertainHistoryGroupIds: [...uncertainGroups],
      unattributedItems: result.unattributable.map((u) => ({
        kind: u.kind,
        sourceId: u.sourceId,
        chargeId: u.chargeId,
        chargeNumber: numbers.get(u.chargeId) ?? '',
        childId: u.childId,
        amount: money(u.amount),
        reason: u.reason,
      })),
    };
  }
}

function nextMonth(period: string): string {
  const d = asDate(period);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return dateOnly(d);
}
