import { Injectable, Logger } from '@nestjs/common';
import {
  BILLING_MODE_BY_CATEGORY,
  PERMISSIONS,
  type AdjustmentView,
  type AllocationView,
  type ChargeCalculation,
  type ChargeDetail,
  type ChargeListItem,
  type ChargeListResponse,
  type ChargeQuery,
  type ChargeStatus,
  type PartialFirstMonthSnapshot,
  type TariffCategory,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import {
  BillingError,
  computeMonthlyCharge,
  computeOneTimeCharge,
  isVoucherCondition,
  monthEnd,
  monthStart,
  nextMonth,
  type ConditionForBilling,
  type SegmentCondition,
} from './domain/billing.js';
import { D, Decimal, minD, money, parseMoney } from './domain/money.js';
import { randomUUID } from 'node:crypto';
import {
  FinanceCore,
  asDate,
  childView,
  currentMonth,
  dateOnly,
  person,
  today,
  ym,
} from './finance-core.js';
import { FinanceOps } from './finance-ops.js';

const CONDITION_SELECT = {
  id: true,
  branchId: true,
  version: true,
  validFrom: true,
  validTo: true,
  tariffId: true,
  priceVersionId: true,
  tariffSnapshot: true,
  basePrice: true,
  surchargeAmount: true,
  discountType: true,
  discountPercent: true,
  discountAmount: true,
  discountValidUntil: true,
  finalPrice: true,
  parentAmount: true,
  voucherFundingAmount: true,
  paymentType: true,
  coachId: true,
  slots: { select: { dayOfWeek: true } },
} as const;

type ConditionRow = Prisma.ChildServiceConditionGetPayload<{ select: typeof CONDITION_SELECT }>;

export function conditionForBilling(
  category: TariffCategory,
  c: ConditionRow,
): ConditionForBilling {
  const snapshot = (c.tariffSnapshot ?? {}) as { lessonsPerMonth?: number | null };
  return {
    category,
    basePrice: c.basePrice,
    surchargeAmount: c.surchargeAmount,
    discountType: c.discountType,
    discountPercent: c.discountPercent,
    discountAmount: c.discountAmount,
    discountValidUntil: c.discountValidUntil ? dateOnly(c.discountValidUntil) : null,
    finalPrice: c.finalPrice,
    parentAmount: c.parentAmount,
    voucherFundingAmount: c.voucherFundingAmount,
    weekdays: [...new Set(c.slots.map((s) => s.dayOfWeek))],
    lessonsPerMonth: snapshot.lessonsPerMonth ?? null,
    paymentType: c.paymentType,
  };
}

/** Версия условий, действующая на дату (или первая версия, если дата раньше начала). */
function conditionOn(conditions: readonly ConditionRow[], date: string): ConditionRow | null {
  const sorted = [...conditions].sort((a, b) => a.version - b.version);
  const active = sorted.filter(
    (c) => dateOnly(c.validFrom) <= date && (!c.validTo || dateOnly(c.validTo) >= date),
  );
  return active.at(-1) ?? null;
}

interface AccrualReport {
  month: string;
  created: number;
  existing: number;
  skipped: { serviceId: string; reason: string }[];
}

/**
 * Начисления (ТЗ 2.2.4–2.2.6). Автоначисление — BullMQ 1-го числа и при каждом старте/повторе:
 * `source_key` (услуга × месяц) исключает второе начисление при повторном запуске или сбое.
 */
@Injectable()
export class ChargesService {
  private readonly logger = new Logger(ChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly ops: FinanceOps,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Автоначисление
  // -------------------------------------------------------------------------
  /**
   * Формирует начисления текущего месяца (и пропущенных месяцев после сбоя) по активным услугам.
   * Месяцы до `accrual_start_month` организации и до записи услуги в систему не начисляются —
   * финансовая история задним числом не создаётся.
   */
  async runAccrual(now = new Date()): Promise<AccrualReport[]> {
    const month = currentMonth(now);
    const settings = await this.prisma.organizationFinanceSettings.findMany({
      where: { accrualStartMonth: { not: null, lte: asDate(month) } },
    });
    const reports: AccrualReport[] = [];
    for (const s of settings) {
      const start = dateOnly(s.accrualStartMonth as Date);
      reports.push(await this.accrueOrganization(s.organizationId, start, month));
    }
    return reports;
  }

  private async accrueOrganization(organizationId: string, startMonth: string, month: string) {
    const report: AccrualReport = { month, created: 0, existing: 0, skipped: [] };
    const categories = (Object.keys(BILLING_MODE_BY_CATEGORY) as TariffCategory[]).filter(
      (c) => BILLING_MODE_BY_CATEGORY[c] !== 'MANUAL',
    );
    const services = await this.prisma.childService.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        category: { in: categories },
        startDate: { lte: asDate(monthEnd(month)) },
      },
      select: { id: true, category: true, startDate: true, createdAt: true },
    });
    for (const svc of services) {
      const mode = BILLING_MODE_BY_CATEGORY[svc.category];
      const created = monthStart(dateOnly(svc.createdAt));
      const first = [startMonth, monthStart(dateOnly(svc.startDate)), created].sort().at(-1)!;
      const months: string[] = [];
      if (mode === 'ONE_TIME') months.push(first <= month ? first : month);
      else for (let m = first; m <= month; m = nextMonth(m)) months.push(m);
      for (const m of months) {
        try {
          const r = await this.accrueService(svc.id, m, null, { autoOffset: true });
          if (r === 'created') report.created++;
          else report.existing++;
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          report.skipped.push({ serviceId: svc.id, reason });
          this.logger.warn({ serviceId: svc.id, month: m, reason }, 'Начисление не сформировано');
        }
      }
    }
    return report;
  }

  /** Одно начисление по услуге за месяц: идемпотентно (`source_key`), под блокировкой ребёнка. */
  async accrueService(
    serviceId: string,
    month: string,
    userId: string | null,
    opts: { autoOffset?: boolean } = {},
  ): Promise<'created' | 'exists'> {
    const service = await this.prisma.childService.findUniqueOrThrow({
      where: { id: serviceId },
      select: {
        id: true,
        organizationId: true,
        childId: true,
        branchId: true,
        category: true,
        startDate: true,
        createdAt: true,
        status: true,
        conditions: { select: { ...CONDITION_SELECT, kind: true } },
      },
    });
    const mode = BILLING_MODE_BY_CATEGORY[service.category];
    if (mode === 'MANUAL') throw new BillingError('Категория без автоначисления');
    const sourceKey =
      mode === 'ONE_TIME' ? `svc:${service.id}:once` : `svc:${service.id}:${ym(month)}`;
    const exists = await this.prisma.charge.findUnique({
      where: { sourceKey },
      select: { id: true },
    });
    if (exists) return 'exists';
    if (await this.core.isClosed(service.organizationId, month))
      throw new BillingError(`Месяц ${ym(month)} закрыт — начисление не формируется`);

    const start = dateOnly(service.startDate);
    const from = start > month ? start : month;
    const condition = conditionOn(service.conditions, from);
    if (!condition) throw new BillingError('Нет версии условий на начало начисляемого периода');
    const billing = conditionForBilling(service.category, condition);
    // Перевод внутри месяца до формирования начисления: части по версиям условий (Замечания 1.1).
    const later: SegmentCondition[] =
      mode === 'MONTHLY'
        ? service.conditions
            .filter(
              (c) =>
                c.kind === 'TRANSFER' &&
                dateOnly(c.validFrom) > from &&
                dateOnly(c.validFrom) <= monthEnd(month),
            )
            .map((c) => ({
              validFrom: dateOnly(c.validFrom),
              validTo: c.validTo ? dateOnly(c.validTo) : null,
              conditionId: c.id,
              coachId: c.coachId,
              tariffId: c.tariffId,
              condition: conditionForBilling(service.category, c),
            }))
        : [];
    const segmentIds = {
      conditionId: condition.id,
      coachId: condition.coachId,
      tariffId: condition.tariffId,
    };
    let computed =
      mode === 'ONE_TIME'
        ? computeOneTimeCharge(start, billing)
        : computeMonthlyCharge(month, start, billing, later, segmentIds);
    // Ф2 (ADR-085): первый неполный месяц — полная цена, перерасчёт позже; только для услуг,
    // созданных после включения режима; существующие PRORATED начисления не меняются.
    if (mode === 'MONTHLY' && computed.calculation.mode === 'PRORATED' && later.length === 0) {
      const full = await this.partialFirstPlan(
        this.prisma,
        service.organizationId,
        service.createdAt,
        month,
        billing,
        segmentIds,
        computed,
      );
      if (full) computed = full;
    }

    return this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, service.childId);
      const again = await tx.charge.findUnique({ where: { sourceKey }, select: { id: true } });
      if (again) return 'exists' as const;
      const charge = await tx.charge.create({
        data: {
          organizationId: service.organizationId,
          branchId: condition.branchId,
          childId: service.childId,
          serviceId: service.id,
          conditionId: condition.id,
          tariffId: condition.tariffId,
          priceVersionId: condition.priceVersionId,
          category: service.category,
          kind: mode === 'ONE_TIME' ? 'ONE_TIME' : 'MONTHLY',
          period: asDate(mode === 'ONE_TIME' ? monthStart(start > month ? start : month) : month),
          // Дата формирования начисления (ТЗ 2.2.4: «первого числа формируется»).
          accrualDate: asDate(today()),
          amount: computed.amount,
          voucherFundingAmount: computed.voucherFunding,
          calculation: computed.calculation as unknown as Prisma.InputJsonValue,
          sourceKey,
          createdById: userId,
        },
      });
      await this.audit.record(
        {
          actorUserId: userId,
          action: 'finance.charge_created',
          entityType: 'Charge',
          entityId: charge.id,
          organizationId: service.organizationId,
          branchId: condition.branchId,
          data: {
            number: charge.number,
            serviceId: service.id,
            period: ym(month),
            amount: money(computed.amount),
            mode: computed.calculation.mode,
            source: userId ? 'manual_run' : 'scheduler',
          },
        },
        tx,
      );
      if (opts.autoOffset && mode === 'MONTHLY' && computed.amount.gt(0))
        await this.autoOffset(tx, charge.id, service.id, service.childId, service.organizationId);
      return 'created' as const;
    });
  }

  /**
   * Режим FULL_THEN_RECALC: возвращает расчёт «полная цена» со снимком будущего перерасчёта или
   * null (PRORATE, ваучер, услуга создана до включения режима, перерасчёт нулевой).
   * Ваучерные услуги не затрагиваются (Q-FB17-11д не решён).
   */
  async partialFirstPlan(
    db: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    serviceCreatedAt: Date,
    month: string,
    billing: ConditionForBilling,
    ids: { conditionId: string | null; coachId: string | null; tariffId: string | null },
    prorated: ReturnType<typeof computeMonthlyCharge>,
  ): Promise<ReturnType<typeof computeMonthlyCharge> | null> {
    const settings = await db.organizationFinanceSettings.findUnique({
      where: { organizationId },
      select: {
        partialFirstMonthMode: true,
        partialFirstMonthTrigger: true,
        partialFirstMonthSince: true,
      },
    });
    if (
      !settings ||
      settings.partialFirstMonthMode !== 'FULL_THEN_RECALC' ||
      !settings.partialFirstMonthTrigger ||
      !settings.partialFirstMonthSince ||
      serviceCreatedAt < settings.partialFirstMonthSince ||
      isVoucherCondition(billing)
    )
      return null;
    const full = computeMonthlyCharge(month, month, billing, [], ids);
    const recalc = full.amount.sub(prorated.amount);
    if (recalc.lte(0)) return null;
    const snapshot: PartialFirstMonthSnapshot = {
      trigger: settings.partialFirstMonthTrigger,
      from: prorated.calculation.from,
      k: prorated.calculation.k,
      n: prorated.calculation.n,
      proratedAmount: money(prorated.amount),
      expectedRecalc: money(recalc),
    };
    full.calculation.partialFirst = snapshot;
    full.calculation.notes.push(
      `Режим «полное начисление, затем перерасчёт» (ADR-085): после ${
        snapshot.trigger === 'AFTER_PAYMENT' ? 'оплаты' : 'первого занятия'
      } будет создан перерасчёт на ${money(recalc)} ₸ (К=${snapshot.k}, N=${snapshot.n})`,
    );
    return full;
  }

  /**
   * Автозачёт остатка (Замечания 30.11, 1.1; Q-CF-02): в той же транзакции, что создаёт
   * ежемесячное начисление, только в него и только из доступного остатка (резерв возврата не
   * трогается). Первое начисление новой услуги — с подтверждением (ТЗ 2.2.11). Оплаты не создаются.
   */
  private async autoOffset(
    tx: Prisma.TransactionClient,
    chargeId: string,
    serviceId: string,
    childId: string,
    organizationId: string,
  ) {
    const settings = await tx.organizationFinanceSettings.findUnique({
      where: { organizationId },
      select: { autoOffsetOnAccrual: true },
    });
    if (settings && !settings.autoOffsetOnAccrual) return;
    const earlier = await tx.charge.count({ where: { serviceId, id: { not: chargeId } } });
    if (earlier === 0) return;
    const totals = await this.core.accountTotals(tx, childId);
    if (totals.available.lte(0)) return;
    const [state] = await this.core.chargeStates(tx, { id: chargeId });
    if (!state) return;
    const amount = minD(totals.available, state.remaining);
    if (amount.lte(0)) return;
    await tx.paymentAllocation.create({
      data: {
        organizationId,
        childId,
        chargeId,
        paymentId: null,
        source: 'BALANCE',
        amount,
        explicit: false,
        automatic: true,
        operationId: randomUUID(),
        createdById: null,
      },
    });
    await this.audit.record(
      {
        actorUserId: null,
        action: 'finance.balance_auto_offset',
        entityType: 'Charge',
        entityId: chargeId,
        organizationId,
        data: {
          childId,
          amount: money(amount),
          availableBefore: money(totals.available),
          remainingBefore: money(state.remaining),
        },
      },
      tx,
    );
  }

  /**
   * «К оплате» при оформлении (Замечания 30.11, 1.1): родитель платит полную цену абонемента;
   * начисление месяца — по занятиям ребёнка; разница остаётся на лицевом счёте. Оплат не создаёт.
   */
  async payable(ctx: AccessContext, serviceId: string) {
    const service = await this.prisma.childService.findUnique({
      where: { id: serviceId },
      select: {
        id: true,
        organizationId: true,
        branchId: true,
        childId: true,
        category: true,
        startDate: true,
        createdAt: true,
        conditions: { select: CONDITION_SELECT },
      },
    });
    if (
      !service ||
      (!ctx.canAccess(PERMISSIONS.SERVICES_ENROLL, service) &&
        !ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, service) &&
        !ctx.canAccess(PERMISSIONS.FINANCE_READ, service))
    )
      throw AppException.notFound('Услуга не найдена');
    const mode = BILLING_MODE_BY_CATEGORY[service.category];
    const start = dateOnly(service.startDate);
    const month = start > currentMonth() ? monthStart(start) : currentMonth();
    const condition = conditionOn(service.conditions, start > month ? start : month);
    if (!condition) throw AppException.conflict('Нет версии условий услуги');
    const billing = conditionForBilling(service.category, condition);
    const fullPrice = billing.parentAmount;
    const existing = await this.prisma.charge.findUnique({
      where: {
        sourceKey:
          mode === 'ONE_TIME' ? `svc:${service.id}:once` : `svc:${service.id}:${ym(month)}`,
      },
      select: { id: true, amount: true, calculation: true },
    });
    let monthCharge: Decimal | null = null;
    let calcMode: ChargeCalculation['mode'] | null = null;
    if (existing) {
      monthCharge = existing.amount;
      calcMode = (existing.calculation as unknown as ChargeCalculation).mode;
    } else if (mode === 'MONTHLY') {
      let c = computeMonthlyCharge(month, start, billing);
      if (c.calculation.mode === 'PRORATED')
        c =
          (await this.partialFirstPlan(
            this.prisma,
            service.organizationId,
            service.createdAt,
            month,
            billing,
            { conditionId: condition.id, coachId: null, tariffId: null },
            c,
          )) ?? c;
      monthCharge = c.amount;
      calcMode = c.calculation.mode;
    } else if (mode === 'ONE_TIME') monthCharge = fullPrice;
    const remainder = monthCharge && fullPrice.gt(monthCharge) ? fullPrice.sub(monthCharge) : D(0);
    const settings = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId: service.organizationId },
      select: { autoOffsetOnAccrual: true },
    });
    return {
      serviceId: service.id,
      month: ym(month),
      fullPrice: money(fullPrice),
      monthCharge: monthCharge ? money(monthCharge) : null,
      mode: calcMode,
      expectedBalanceRemainder: money(remainder),
      chargeId: existing?.id ?? null,
      autoOffsetNextMonth: mode === 'MONTHLY' && (settings?.autoOffsetOnAccrual ?? true),
    };
  }

  /**
   * Начисление текущего месяца по только что оформленной услуге (тот же идемпотентный механизм,
   * что и фоновое задание): чтобы сразу предложить зачёт остатка лицевого счёта (ТЗ 2.2.11).
   */
  async accrueAfterEnrollment(ctx: AccessContext, user: RequestUser, serviceId: string) {
    const service = await this.prisma.childService.findUnique({
      where: { id: serviceId },
      select: { organizationId: true, branchId: true, category: true },
    });
    if (!service) throw AppException.notFound('Услуга не найдена');
    if (
      !ctx.canAccess(PERMISSIONS.SERVICES_ENROLL, service) &&
      !ctx.canAccess(PERMISSIONS.FINANCE_CHARGES_MANAGE, service)
    )
      throw AppException.notFound('Услуга не найдена');
    if (BILLING_MODE_BY_CATEGORY[service.category] === 'MANUAL')
      return { result: 'manual' as const };
    const settings = await this.prisma.organizationFinanceSettings.findUnique({
      where: { organizationId: service.organizationId },
    });
    const month = currentMonth();
    if (!settings?.accrualStartMonth || dateOnly(settings.accrualStartMonth) > month)
      return { result: 'not_started' as const };
    try {
      return { result: await this.accrueService(serviceId, month, user.id) };
    } catch (error) {
      return { result: 'skipped' as const, reason: (error as Error).message };
    }
  }

  // -------------------------------------------------------------------------
  // Реестр и карточка (ТЗ 2.2.6)
  // -------------------------------------------------------------------------
  async list(ctx: AccessContext, q: ChargeQuery): Promise<ChargeListResponse> {
    const scope = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_CHARGES_READ, 'c');
    if (!scope) throw AppException.forbidden();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
    const where: Prisma.Sql[] = [scope, this.core.searchClause(q.search, 'ch')];
    if (q.branchId) where.push(Prisma.sql`c.branch_id = ${q.branchId}::uuid`);
    if (q.childId) where.push(Prisma.sql`c.child_id = ${q.childId}::uuid`);
    if (q.serviceId) where.push(Prisma.sql`c.service_id = ${q.serviceId}::uuid`);
    if (q.period) where.push(Prisma.sql`c.period = ${`${q.period.slice(0, 7)}-01`}::date`);
    if (q.category) where.push(Prisma.sql`c.category = ${q.category}::tariff_category`);
    if (q.directionId) where.push(Prisma.sql`t.direction_id = ${q.directionId}::uuid`);
    const statusFilter = q.status ? Prisma.sql`WHERE status = ${q.status}` : Prisma.empty;
    // Суммы корректировок/распределений считаются один раз на начисление предагрегированными LEFT JOIN,
    // ограниченными теми же фильтрами (без них — полное сканирование журналов сети при выборке одного ребёнка).
    const matched = Prisma.sql`
      SELECT c.id FROM charges c
      JOIN children ch ON ch.id = c.child_id
      JOIN tariffs t ON t.id = c.tariff_id
      WHERE ${Prisma.join(where, ' AND ')}`;
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        number: string;
        kind: ChargeListItem['kind'];
        child_id: string;
        branch_id: string;
        service_id: string | null;
        tariff_id: string;
        category: TariffCategory;
        period: Date;
        accrual_date: Date;
        amount: Prisma.Decimal;
        voucher_funding_amount: Prisma.Decimal;
        adj: Prisma.Decimal;
        adj_n: bigint;
        paid: Prisma.Decimal;
        status: ChargeStatus;
        created_at: Date;
        total: bigint;
        t_amount: Prisma.Decimal;
        t_adj: Prisma.Decimal;
        t_paid: Prisma.Decimal;
        t_rem: Prisma.Decimal;
      }[]
    >`
      WITH s AS (
        SELECT c.id, c.number, c.kind, c.child_id, c.branch_id, c.service_id, c.tariff_id, c.category,
               c.period, c.accrual_date, c.amount, c.voucher_funding_amount, c.created_at,
               COALESCE(adj.s, 0) AS adj,
               COALESCE(adj.n, 0) AS adj_n,
               COALESCE(pd.s, 0) AS paid
        FROM charges c
        JOIN children ch ON ch.id = c.child_id
        JOIN tariffs t ON t.id = c.tariff_id
        LEFT JOIN (
          SELECT j.charge_id, SUM(j.amount) AS s, COUNT(*) AS n FROM charge_adjustments j
          WHERE j.charge_id IN (${matched}) GROUP BY j.charge_id
        ) adj ON adj.charge_id = c.id
        LEFT JOIN (
          SELECT a.charge_id, SUM(a.amount) AS s FROM payment_allocations a
          WHERE a.revoked_at IS NULL AND a.charge_id IN (${matched}) GROUP BY a.charge_id
        ) pd ON pd.charge_id = c.id
        WHERE ${Prisma.join(where, ' AND ')}
      ), st AS (
        SELECT s.*, CASE
          WHEN s.amount + s.adj - s.paid <= 0 THEN CASE WHEN s.adj_n > 0 THEN 'RECALCULATED' ELSE 'PAID' END
          WHEN s.paid > 0 THEN 'PARTIAL' ELSE 'UNPAID' END AS status
        FROM s
      )
      SELECT st.*, COUNT(*) OVER () AS total,
             SUM(amount) OVER () AS t_amount, SUM(adj) OVER () AS t_adj, SUM(paid) OVER () AS t_paid,
             SUM(GREATEST(amount + adj - paid, 0)) OVER () AS t_rem
      FROM st ${statusFilter}
      ORDER BY period DESC, number DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const [children, branches, tariffs] = await Promise.all([
      this.prisma.child.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.child_id))] } },
        select: { id: true, lastName: true, firstName: true, middleName: true, code: true },
      }),
      this.prisma.branch.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.branch_id))] } },
        select: { id: true, name: true },
      }),
      this.prisma.tariff.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.tariff_id))] } },
        select: { id: true, name: true },
      }),
    ]);
    const cm = new Map(children.map((c) => [c.id, childView(c)]));
    const bm = new Map(branches.map((b) => [b.id, b]));
    const tm = new Map(tariffs.map((t) => [t.id, t]));
    const first = rows[0];
    return {
      items: rows.map((r) => {
        const net = D(r.amount).add(D(r.adj));
        const remaining = net.sub(D(r.paid));
        return {
          id: r.id,
          number: r.number,
          kind: r.kind,
          child: cm.get(r.child_id) ?? { id: r.child_id, fullName: '—', code: '' },
          branch: bm.get(r.branch_id) ?? { id: r.branch_id, name: '—' },
          service: { id: r.service_id, category: r.category },
          tariff: tm.get(r.tariff_id) ?? { id: r.tariff_id, name: '—' },
          period: ym(r.period),
          accrualDate: dateOnly(r.accrual_date),
          amount: money(r.amount),
          voucherFundingAmount: money(r.voucher_funding_amount),
          adjustments: money(r.adj),
          net: money(net),
          paid: money(r.paid),
          remaining: money(remaining.gt(0) ? remaining : 0),
          status: r.status,
          hasAdjustments: Number(r.adj_n) > 0,
          createdAt: r.created_at.toISOString(),
        };
      }),
      total: first ? Number(first.total) : 0,
      page,
      pageSize,
      totals: {
        amount: money(first?.t_amount ?? 0),
        adjustments: money(first?.t_adj ?? 0),
        net: money(D(first?.t_amount ?? 0).add(D(first?.t_adj ?? 0))),
        paid: money(first?.t_paid ?? 0),
        remaining: money(first?.t_rem ?? 0),
      },
    };
  }

  async detail(ctx: AccessContext, id: string): Promise<ChargeDetail> {
    const c = await this.prisma.charge.findUnique({
      where: { id },
      include: {
        child: {
          select: { id: true, lastName: true, firstName: true, middleName: true, code: true },
        },
        branch: { select: { id: true, name: true } },
        tariff: { select: { id: true, name: true } },
        condition: true,
        priceVersion: { select: { id: true, amount: true, effectiveFrom: true, scope: true } },
        createdBy: person,
        adjustments: { include: { createdBy: person }, orderBy: { createdAt: 'asc' } },
        allocations: {
          include: { payment: { select: { number: true } }, createdBy: person, revokedBy: person },
          orderBy: { createdAt: 'asc' },
        },
        recalculations: { select: { id: true, number: true, kind: true, status: true } },
      },
    });
    if (!c) throw AppException.notFound('Начисление не найдено');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_CHARGES_READ, c);
    const [state] = await this.core.chargeStates(this.prisma, { id });
    const tasks = await this.prisma.task.findMany({
      where: {
        OR: [{ adjustments: { some: { chargeId: id } } }, { recalculation: { chargeId: id } }],
      },
      select: { id: true, number: true, title: true, status: true },
    });
    const s = state!;
    return {
      id: c.id,
      number: c.number,
      kind: c.kind,
      trialBookingId: c.trialBookingId,
      child: childView(c.child),
      branch: c.branch,
      service: { id: c.serviceId, category: c.category },
      tariff: c.tariff,
      period: ym(c.period),
      accrualDate: dateOnly(c.accrualDate),
      amount: money(c.amount),
      voucherFundingAmount: money(c.voucherFundingAmount),
      adjustments: money(s.adjustments),
      net: money(s.net),
      paid: money(s.paid),
      remaining: money(s.remaining),
      status: s.status,
      hasAdjustments: s.adjustmentsCount > 0,
      createdAt: c.createdAt.toISOString(),
      calculation: c.calculation as unknown as ChargeCalculation,
      voucherFunding: money(c.voucherFundingAmount),
      reason: c.reason,
      condition: c.condition
        ? {
            id: c.condition.id,
            version: c.condition.version,
            validFrom: dateOnly(c.condition.validFrom),
            validTo: c.condition.validTo ? dateOnly(c.condition.validTo) : null,
            basePrice: money(c.condition.basePrice),
            finalPrice: money(c.condition.finalPrice),
            discountType: c.condition.discountType,
            discountPercent: money(c.condition.discountPercent),
          }
        : null,
      priceVersion: {
        id: c.priceVersion.id,
        amount: money(c.priceVersion.amount),
        effectiveFrom: dateOnly(c.priceVersion.effectiveFrom),
        scope: c.priceVersion.scope,
      },
      adjustmentsList: c.adjustments.map((a) => adjustmentView(a, c.number)),
      allocations: c.allocations.map((a) => allocationView(a, c.number, ym(c.period))),
      recalculations: c.recalculations,
      tasks,
      author: c.createdBy,
      periodClosed: await this.core.isClosed(c.organizationId, dateOnly(c.period)),
    };
  }

  // -------------------------------------------------------------------------
  // Ручные операции
  // -------------------------------------------------------------------------
  /** Ручное начисление по услуге без автоначисления (Q-FIN-05): сумма и причина — от сотрудника. */
  async manualCharge(
    ctx: AccessContext,
    user: RequestUser,
    dto: { serviceId: string; period: string; amount: string; reason: string; requestKey: string },
    client: ClientInfo,
  ) {
    const service = await this.prisma.childService.findUnique({
      where: { id: dto.serviceId },
      select: {
        id: true,
        organizationId: true,
        branchId: true,
        childId: true,
        category: true,
        conditions: { select: CONDITION_SELECT },
      },
    });
    if (!service) throw AppException.notFound('Услуга не найдена');
    this.core.assertResource(ctx, PERMISSIONS.FINANCE_CHARGES_MANAGE, service);
    if (BILLING_MODE_BY_CATEGORY[service.category] !== 'MANUAL')
      throw AppException.conflict(
        'Эта услуга начисляется автоматически — ручное начисление не требуется',
      );
    const amount = this.money(dto.amount);
    const reason = dto.reason.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину'] }]);
    const period = monthStart(dto.period.length === 7 ? `${dto.period}-01` : dto.period);
    await this.core.assertOpen(service.organizationId, period);
    const condition =
      conditionOn(service.conditions, period < today() ? today() : period) ??
      conditionOn(service.conditions, monthEnd(period));
    if (!condition) throw AppException.badRequest('Нет версии условий услуги на этот период');
    const billing = conditionForBilling(service.category, condition);
    const sourceKey = `manual:${dto.requestKey}`;
    return this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, service.childId);
      const existing = await tx.charge.findUnique({ where: { sourceKey } });
      if (existing) return { id: existing.id, number: existing.number, duplicate: true };
      const calc: ChargeCalculation = {
        ...computeOneTimeCharge(period, billing).calculation,
        mode: 'MANUAL',
        total: money(amount),
        notes: [`Цена условий: ${money(billing.parentAmount)} ₸`, 'Сумма указана сотрудником'],
      };
      const charge = await tx.charge.create({
        data: {
          organizationId: service.organizationId,
          branchId: condition.branchId,
          childId: service.childId,
          serviceId: service.id,
          conditionId: condition.id,
          tariffId: condition.tariffId,
          priceVersionId: condition.priceVersionId,
          category: service.category,
          kind: 'MANUAL',
          period: asDate(period),
          accrualDate: asDate(today()),
          amount,
          calculation: calc as unknown as Prisma.InputJsonValue,
          reason,
          sourceKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.charge_manual',
          entityType: 'Charge',
          entityId: charge.id,
          organizationId: service.organizationId,
          branchId: condition.branchId,
          data: {
            number: charge.number,
            serviceId: service.id,
            period: ym(period),
            amount: money(amount),
            reason,
          },
          client,
        },
        tx,
      );
      return { id: charge.id, number: charge.number, duplicate: false };
    });
  }

  /** Исправление начисления (CORRECTION) или списание долга (WRITE_OFF) — отдельные операции. */
  async adjust(
    ctx: AccessContext,
    user: RequestUser,
    chargeId: string,
    dto: {
      kind: 'CORRECTION' | 'WRITE_OFF';
      amount: string;
      direction?: 'DECREASE' | 'INCREASE';
      reason: string;
      requestKey: string;
      taskId?: string | null;
    },
    client: ClientInfo,
  ) {
    const charge = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      select: { id: true, organizationId: true, branchId: true, childId: true },
    });
    if (!charge) throw AppException.notFound('Начисление не найдено');
    const permission =
      dto.kind === 'WRITE_OFF'
        ? PERMISSIONS.FINANCE_DEBT_WRITE_OFF
        : PERMISSIONS.FINANCE_RECALC_APPROVE;
    this.core.assertResource(ctx, permission, charge);
    const reason = dto.reason.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину'] }]);
    const value = this.money(dto.amount);
    const increase = dto.kind === 'CORRECTION' && dto.direction === 'INCREASE';
    const signed = increase ? value : value.neg();
    return this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, charge.childId);
      if (dto.kind === 'WRITE_OFF') {
        // ТЗ 2.2.17: списание — только непогашенного долга, не перерасчёт услуги.
        const [state] = await this.core.chargeStates(tx, { id: chargeId });
        if (!state || value.gt(state.remaining))
          throw AppException.badRequest(
            `Списать можно не больше долга по начислению (${money(state?.remaining ?? 0)} ₸)`,
          );
      }
      const task = dto.taskId
        ? await this.linkableTask(tx, dto.taskId, charge.childId, dto.kind)
        : null;
      const r = await this.ops.postAdjustment(tx, {
        chargeId,
        kind: dto.kind,
        amount: signed,
        reason,
        sourceKey: `adj:${dto.requestKey}`,
        userId: user.id,
        taskId: task?.id ?? null,
        client,
        auditAction:
          dto.kind === 'WRITE_OFF' ? 'finance.debt_written_off' : 'finance.charge_corrected',
      });
      if (task) await this.completeTask(tx, task.id, task.status, r.adjustment.id, user.id);
      return {
        adjustmentId: r.adjustment.id,
        number: r.adjustment.number,
        netAfter: money(r.netAfter),
      };
    });
  }

  /** Задача учёта, которую закрывает операция (ТЗ 2.1.29): одна задача — одна операция. */
  async linkableTask(
    tx: Prisma.TransactionClient,
    taskId: string,
    childId: string,
    kind: string,
    types?: readonly string[],
  ) {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        status: true,
        childId: true,
        kind: true,
        requestType: true,
        financialOperationRef: true,
      },
    });
    if (!task || task.kind !== 'ACCOUNTING_REQUEST' || task.childId !== childId)
      throw AppException.badRequest('Задача учёта не относится к этому ребёнку');
    if (types && (!task.requestType || !types.includes(task.requestType)))
      throw AppException.badRequest('Тип запроса учёта не подходит для этой операции');
    if (task.financialOperationRef)
      throw AppException.conflict('По этой задаче операция уже проведена — повтор невозможен');
    if (await tx.recalculationRequest.findFirst({ where: { taskId }, select: { id: true } }))
      throw AppException.conflict('К этой задаче уже привязан перерасчёт — повтор невозможен');
    if (!['SUBMITTED', 'IN_PROGRESS', 'ON_APPROVAL'].includes(task.status))
      throw AppException.conflict('Задача уже закрыта');
    void kind;
    return task;
  }

  async completeTask(
    tx: Prisma.TransactionClient,
    taskId: string,
    fromStatus: string,
    operationId: string,
    userId: string,
  ) {
    const updated = await tx.task.updateMany({
      where: { id: taskId, status: fromStatus as never, financialOperationRef: null },
      data: { status: 'DONE', closedAt: new Date(), financialOperationRef: operationId },
    });
    if (updated.count !== 1) throw AppException.conflict('Задача изменилась. Обновите страницу.');
    await tx.taskEvent.create({
      data: {
        taskId,
        action: 'finance_operation',
        fromStatus: fromStatus as never,
        toStatus: 'DONE',
        comment: `Проведена финансовая операция ${operationId}`,
        actorId: userId,
      },
    });
  }

  private money(raw: string): Decimal {
    try {
      return parseMoney(raw);
    } catch (error) {
      throw AppException.validation([{ field: 'amount', messages: [(error as Error).message] }]);
    }
  }
}

export function adjustmentView(
  a: Prisma.ChargeAdjustmentGetPayload<{ include: { createdBy: typeof person } }>,
  chargeNumber: string,
): AdjustmentView {
  return {
    id: a.id,
    number: a.number,
    kind: a.kind,
    chargeId: a.chargeId,
    chargeNumber,
    amount: money(a.amount),
    netBefore: money(a.netBefore),
    netAfter: money(a.netAfter),
    reason: a.reason,
    postingPeriod: ym(a.postingPeriod),
    priorPeriod: a.priorPeriod,
    recalculationId: a.recalculationId,
    taskId: a.taskId,
    author: a.createdBy,
    createdAt: a.createdAt.toISOString(),
  };
}

export function allocationView(
  a: Prisma.PaymentAllocationGetPayload<{
    include: {
      payment: { select: { number: true } };
      createdBy: typeof person;
      revokedBy: typeof person;
    };
  }>,
  chargeNumber: string,
  period: string,
): AllocationView {
  return {
    id: a.id,
    chargeId: a.chargeId,
    chargeNumber,
    period,
    paymentId: a.paymentId,
    paymentNumber: a.payment?.number ?? null,
    source: a.source,
    amount: money(a.amount),
    explicit: a.explicit,
    automatic: a.automatic,
    author: a.createdBy,
    createdAt: a.createdAt.toISOString(),
    revokedAt: a.revokedAt?.toISOString() ?? null,
    revokedBy: a.revokedBy,
    revokeReason: a.revokeReason,
  };
}
