import { Injectable } from '@nestjs/common';
import {
  EMPLOYEE_CATEGORIES,
  EMPLOYEE_CATEGORY_LABELS,
  PERMISSIONS,
  type EmployeeCategory,
  type KpiCard,
  type KpiFinanceBlock,
  type KpiFotBlock,
  type KpiPeriod,
} from '@izumrud/shared';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { D, ZERO, money, type Decimal } from '../../finance/domain/money.js';
import { derivePayout } from '../../payroll/payout-status.js';
import { validatePeriod, type AnalyticsScope } from '../scope.js';
import { KpiDashboardService, reportDrill, type KpiQuery } from './dashboard.service.js';
import { loadEmployeeCategories } from './employee-category.js';
import {
  METHODOLOGY,
  noAccessCell,
  noAccessValue,
  pendingCell,
  pendingValue,
  previousPeriod,
} from './kpi-core.js';
import { sourceScope } from './kpi-scope.js';

const P = PERMISSIONS;

const PAID_CARD = {
  code: 'PAID',
  label: 'Оплачено',
  dataset: 'payments',
  measure: 'amount',
  source: 'Набор данных «Оплаты»: по дате оплаты, природа суммы — поступления',
  methodology: 'PAID',
  permission: P.FINANCE_REPORTS_READ,
} as const;

interface FotRow {
  id: string;
  employee_id: string;
  month: Date;
  accrued: Prisma.Decimal;
  net: Prisma.Decimal;
  paid: Prisma.Decimal;
}

/**
 * Финансовый блок ТЗ 2.5.4: «начислено», «оплачено», «оборот услуг», «задолженность» — четыре отдельные
 * карточки (оборот — методика не утверждена), «положительные остатки лицевых счетов» — отдельно как
 * обязательства школы, и блок ФОТ. Деньги и остатки не смешиваются и не складываются.
 */
@Injectable()
export class KpiFinanceBlockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: KpiDashboardService,
  ) {}

  async finance(ctx: AccessContext, q: KpiQuery): Promise<KpiFinanceBlock> {
    validatePeriod(q.from, q.to);
    const base = await this.dashboard.baseScope(ctx, q);
    const period: KpiPeriod = { from: q.from, to: q.to };
    const prev = previousPeriod(period);
    const [charged, paid, debt, positive, fot] = await Promise.all([
      this.moneyCard(ctx, base, period, prev, {
        code: 'CHARGED',
        label: 'Начислено',
        dataset: 'charges',
        measure: 'charged',
        source: 'Набор данных «Начисления»: расчётные месяцы периода, природа суммы — начисления',
        methodology: 'CHARGED',
        permission: P.FINANCE_REPORTS_READ,
      }),
      this.moneyCard(ctx, base, period, prev, PAID_CARD),
      this.moneyCard(ctx, base, period, prev, {
        code: 'DEBT',
        label: 'Задолженность',
        dataset: 'debts',
        measure: 'debt',
        source: 'Набор данных «Задолженность на дату», журнал лицевых счетов',
        methodology: 'DEBT',
        permission: P.FINANCE_REPORTS_READ,
      }),
      this.moneyCard(ctx, base, period, prev, {
        code: 'POSITIVE_BALANCES',
        label: 'Положительные остатки лицевых счетов',
        dataset: 'accounts',
        measure: 'positive_balance',
        source:
          'Набор данных «Лицевые счета» (accounts): обязательства школы перед клиентами, НЕ выручка (ТЗ 2.5.4)',
        methodology: 'POSITIVE_BALANCES',
        permission: P.FINANCE_REPORTS_READ,
      }),
      this.fotBlock(ctx, base, period),
    ]);
    return {
      organizationId: base.organizationId,
      branchId: q.branchId ?? null,
      period,
      charged,
      paid,
      turnover: await this.turnoverCard(period),
      debt,
      positiveBalances: positive,
      fot,
      notes: [
        'Начислено, оплачено, оборот услуг и задолженность — разные показатели и не суммируются; остатки счетов в выручку не входят.',
      ],
    };
  }

  /**
   * Только карточка «Оплачено» (без предыдущего периода, остальных карточек и ФОТ): та же карточка, что в
   * `finance()` — значение, статус, компоненты и причина совпадают. Для потребителей одной карточки (обзор сети ГО).
   */
  async paidCard(ctx: AccessContext, q: KpiQuery): Promise<KpiCard> {
    validatePeriod(q.from, q.to);
    const base = await this.dashboard.baseScope(ctx, q);
    return this.moneyCard(ctx, base, { from: q.from, to: q.to }, null, PAID_CARD);
  }

  private async turnoverCard(period: KpiPeriod): Promise<KpiCard> {
    return this.dashboard.card(
      {
        code: 'MAIN_SERVICES_TURNOVER',
        label: 'Оборот услуг',
        unit: 'MONEY_KZT',
        source: 'Методика не утверждена',
        methodology: { ...METHODOLOGY.TURNOVER },
      },
      period,
      null,
      async () => pendingValue('На согласовании с заказчиком: начисления или оплаты, категории'),
    );
  }

  private async moneyCard(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
    prev: KpiPeriod | null,
    d: {
      code: string;
      label: string;
      dataset: string;
      measure: string;
      source: string;
      methodology: keyof typeof METHODOLOGY;
      permission: (typeof P)[keyof typeof P];
    },
  ): Promise<KpiCard> {
    const scope = await sourceScope(this.prisma, ctx, d.permission, base);
    const query = (p: KpiPeriod) =>
      this.dashboard.reportQuery(scope ?? base, d.dataset, [d.measure], p);
    return this.dashboard.card(
      {
        code: d.code,
        label: d.label,
        unit: 'MONEY_KZT',
        source: d.source,
        methodology: { ...METHODOLOGY[d.methodology] },
        drills: scope ? [reportDrill(d.label, query(period), d.measure)] : [],
      },
      period,
      prev,
      async (p) => {
        if (!scope) return noAccessValue();
        const t = await this.dashboard.totals(ctx, query(p));
        return t ? { status: 'OK', value: String(t[d.measure]) } : noAccessValue();
      },
    );
  }

  /**
   * ФОТ: ведомости актуального запуска периодов APPROVED/PAID (как набор данных `payroll_fot`),
   * месяц ведомости в периоде. Выплачено/невыплачено — `derivePayout` (ТЗ 2.3.16). Только уровень
   * организации; «удержано», «ФОТ по филиалам» и «ФОТ/оборот» — без числа (Q-AN-05, Q-AN-01).
   */
  async fotBlock(
    ctx: AccessContext,
    base: AnalyticsScope,
    period: KpiPeriod,
  ): Promise<KpiFotBlock> {
    const org = base.organizationId;
    const source =
      'Расчётные ведомости актуального запуска утверждённых и выплаченных периодов; выплаты с учётом отмен';
    const methodology = { ...METHODOLOGY.FOT };
    const shell = {
      withheld: pendingCell(
        'Q-AN-05',
        '«Удержано»: не определено, что входит (налоги сотрудника и/или удержания): на согласовании с заказчиком',
      ),
      fotToTurnover: pendingCell(
        'Q-AN-01',
        'ФОТ/оборот: знаменатель «оборот основных услуг» не определён: на согласовании с заказчиком',
      ),
      byBranch: pendingCell(
        'Q-AN-05',
        'ФОТ по филиалам: правило отнесения на согласовании с заказчиком',
      ),
      byRole: [] as KpiFotBlock['byRole'],
      byMonth: [] as KpiFotBlock['byMonth'],
      source,
      methodology,
    };
    const empty = {
      accrued: null,
      net: null,
      paidOut: null,
      unpaid: null,
    };
    if (
      !ctx.canAccess(P.PAYROLL_READ, { organizationId: org }) ||
      !ctx.canAccess(P.ANALYTICS_FOT_READ, { organizationId: org })
    )
      return {
        status: 'NO_ACCESS',
        reason: 'Нужны права на просмотр зарплаты и ФОТ в аналитике на уровне организации',
        ...empty,
        ...shell,
        withheld: noAccessCell(),
        fotToTurnover: noAccessCell(),
        byBranch: noAccessCell(),
      };
    if (base.branchIds !== null)
      return {
        status: 'METHODOLOGY_PENDING',
        reason: 'ФОТ по филиалам: правило отнесения на согласовании с заказчиком',
        ...empty,
        ...shell,
      };

    const rows = await this.prisma.$queryRaw<FotRow[]>(Prisma.sql`
      SELECT ps.id, ps.employee_id, ps.month, ps.accrued, ps.net,
        COALESCE((SELECT SUM(po.amount) FROM payroll_payouts po WHERE po.statement_id = ps.id), 0) AS paid
      FROM payroll_statements ps
      JOIN payroll_runs pr ON pr.id = ps.run_id
      JOIN payroll_periods pp ON pp.id = pr.period_id AND pp.current_run_id = pr.id
      WHERE ps.organization_id = ${org}::uuid AND pp.status IN ('APPROVED', 'PAID')
        AND ps.month BETWEEN ${period.from}::date AND ${period.to}::date
      ORDER BY ps.month, ps.id`);

    let accrued = ZERO;
    let net = ZERO;
    let paidOut = ZERO;
    let unpaid = ZERO;
    const byMonth = new Map<string, { accrued: Decimal; net: Decimal }>();
    const roleSums = new Map<
      EmployeeCategory,
      { accrued: Decimal; net: Decimal; ids: Set<string> }
    >();
    const employees = [...new Set(rows.map((r) => r.employee_id))];
    const empRows = employees.length
      ? await this.prisma.employee.findMany({
          where: { organizationId: org, id: { in: employees } },
          select: { id: true, userId: true },
        })
      : [];
    const categories = await loadEmployeeCategories(this.prisma, org, empRows, period.to);
    for (const r of rows) {
      accrued = accrued.add(r.accrued);
      net = net.add(r.net);
      const payout = derivePayout(r.net, r.paid);
      paidOut = paidOut.add(payout.paid);
      if (D(r.net).gt(0)) unpaid = unpaid.add(payout.remaining);
      const key = r.month.toISOString().slice(0, 7);
      const m = byMonth.get(key) ?? { accrued: ZERO, net: ZERO };
      byMonth.set(key, { accrued: m.accrued.add(r.accrued), net: m.net.add(r.net) });
      const cat = categories.get(r.employee_id) ?? 'OTHER';
      const s = roleSums.get(cat) ?? { accrued: ZERO, net: ZERO, ids: new Set<string>() };
      s.accrued = s.accrued.add(r.accrued);
      s.net = s.net.add(r.net);
      s.ids.add(r.employee_id);
      roleSums.set(cat, s);
    }
    return {
      status: 'OK',
      reason: null,
      accrued: money(accrued),
      net: money(net),
      paidOut: money(paidOut),
      unpaid: money(unpaid),
      ...shell,
      byRole: EMPLOYEE_CATEGORIES.flatMap((c) => {
        const s = roleSums.get(c);
        return s
          ? [
              {
                category: c,
                label: EMPLOYEE_CATEGORY_LABELS[c],
                accrued: money(s.accrued),
                net: money(s.net),
                employees: s.ids.size,
              },
            ]
          : [];
      }),
      byMonth: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, v]) => ({ month, accrued: money(v.accrued), net: money(v.net) })),
    };
  }
}
