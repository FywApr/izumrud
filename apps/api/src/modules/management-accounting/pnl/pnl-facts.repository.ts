import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { D, money } from '../../finance/domain/money.js';
import { FinanceCore, FINANCE_TZ } from '../../finance/finance-core.js';
import { nextMonth } from '../../finance/domain/billing.js';
import { emptyFacts, type PnlFacts } from './pnl-domain.js';

type Db = Prisma.TransactionClient | PrismaService;

const num = (v: Prisma.Decimal | string | null | undefined): string => money(v ?? 0);
const zone = Prisma.raw(`'${FINANCE_TZ}'`);

/** Условие «запись существовала на момент среза» (null — без среза, текущее состояние). */
const upTo = (asOf: Date | null, col: string) =>
  asOf ? Prisma.sql`${Prisma.raw(col)} <= ${asOf}` : Prisma.sql`TRUE`;

/**
 * Предикат «корректировка прошлого периода» (ТЗ 2.5.16): запись внесена в месяце `month` и относится к
 * более раннему месяцу, который к моменту внесения уже зафиксирован (ADR-062) либо относился к закрытому
 * финансовому месяцу (`charge_adjustments.prior_period`). Источник — журналы, копий нет.
 */
export function enteredInMonth(col: string, month: string): Prisma.Sql {
  return Prisma.sql`((${Prisma.raw(col)} AT TIME ZONE ${zone})::date >= ${month}::date
    AND (${Prisma.raw(col)} AT TIME ZONE ${zone})::date < ${nextMonth(month)}::date)`;
}

export function fixedBefore(orgAlias: string, periodCol: string, createdCol: string): Prisma.Sql {
  return Prisma.sql`EXISTS (SELECT 1 FROM analytics_period_snapshots s
    WHERE s.kind = 'PNL' AND s.organization_id = ${Prisma.raw(orgAlias)}.organization_id
      AND s.month = ${Prisma.raw(periodCol)} AND s.fixed_at < ${Prisma.raw(createdCol)})`;
}

/**
 * Сбор фактов ОПиУ организации за месяц на момент `asOf` (null — текущее состояние). Всегда вся организация:
 * область пользователя применяется позже (`buildPnl`), поэтому снимок можно показать в любой области.
 */
@Injectable()
export class PnlFactsRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
  ) {}

  async collect(
    organizationId: string,
    month: string,
    asOf: Date | null,
    db: Db = this.prisma,
  ): Promise<PnlFacts> {
    const org = await db.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    const facts = emptyFacts(month, org?.name ?? '');
    const [branches, directions] = await Promise.all([
      db.branch.findMany({
        where: { organizationId },
        select: { id: true, name: true, status: true },
        orderBy: { name: 'asc' },
      }),
      db.direction.findMany({ select: { id: true, name: true } }),
    ]);
    facts.branches = branches.map((b) => ({
      id: b.id,
      name: b.name,
      active: b.status === 'ACTIVE',
    }));
    facts.directions = directions;

    // ---- доход: начисления месяца (метод начисления, ТЗ 2.2.4) по филиалу и направлению
    type Agg = { branch_id: string; direction_id: string | null; v: Prisma.Decimal | null };
    const charges = await db.$queryRaw<
      {
        branch_id: string;
        direction_id: string | null;
        charged: Prisma.Decimal | null;
        voucher: Prisma.Decimal | null;
        discounts: Prisma.Decimal | null;
      }[]
    >`
      SELECT c.branch_id, t.direction_id, SUM(c.amount) AS charged,
             SUM(c.voucher_funding_amount) AS voucher,
             SUM(CASE WHEN (c.calculation->>'discountAmount') ~ '^[0-9]+(\\.[0-9]+)?$'
                      THEN (c.calculation->>'discountAmount')::numeric ELSE 0 END) AS discounts
      FROM charges c JOIN tariffs t ON t.id = c.tariff_id
      WHERE c.organization_id = ${organizationId}::uuid AND c.period = ${month}::date
        AND ${upTo(asOf, 'c.created_at')}
      GROUP BY c.branch_id, t.direction_id`;
    const adjustments = await db.$queryRaw<
      { branch_id: string; direction_id: string | null; kind: string; v: Prisma.Decimal | null }[]
    >`
      SELECT c.branch_id, t.direction_id, j.kind::text AS kind, SUM(j.amount) AS v
      FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id JOIN tariffs t ON t.id = c.tariff_id
      WHERE c.organization_id = ${organizationId}::uuid AND c.period = ${month}::date
        AND ${upTo(asOf, 'j.created_at')} AND ${upTo(asOf, 'c.created_at')}
      GROUP BY c.branch_id, t.direction_id, j.kind`;
    const debt = await db.$queryRaw<Agg[]>`
      SELECT x.branch_id, x.direction_id, SUM(GREATEST(x.net - x.paid, 0)) AS v FROM (
        SELECT c.branch_id, t.direction_id,
          c.amount + COALESCE((SELECT SUM(j.amount) FROM charge_adjustments j
                               WHERE j.charge_id = c.id AND ${upTo(asOf, 'j.created_at')}), 0) AS net,
          COALESCE((SELECT SUM(a.amount) FROM payment_allocations a
                    WHERE a.charge_id = c.id AND ${upTo(asOf, 'a.created_at')}
                      AND (a.revoked_at IS NULL OR ${asOf ? Prisma.sql`a.revoked_at > ${asOf}` : Prisma.sql`FALSE`})), 0) AS paid
        FROM charges c JOIN tariffs t ON t.id = c.tariff_id
        WHERE c.organization_id = ${organizationId}::uuid AND c.period = ${month}::date
          AND ${upTo(asOf, 'c.created_at')}
      ) x GROUP BY x.branch_id, x.direction_id`;
    const prior = await db.$queryRaw<Agg[]>`
      SELECT y.branch_id, y.direction_id, SUM(y.v) AS v FROM (
        SELECT j.branch_id, t.direction_id, j.amount AS v
        FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id JOIN tariffs t ON t.id = c.tariff_id
        WHERE j.organization_id = ${organizationId}::uuid AND c.period < ${month}::date
          AND ${enteredInMonth('j.created_at', month)} AND ${upTo(asOf, 'j.created_at')}
          AND (j.prior_period OR ${fixedBefore('j', 'c.period', 'j.created_at')})
        UNION ALL
        SELECT c.branch_id, t.direction_id, c.amount AS v
        FROM charges c JOIN tariffs t ON t.id = c.tariff_id
        WHERE c.organization_id = ${organizationId}::uuid AND c.period < ${month}::date
          AND ${enteredInMonth('c.created_at', month)} AND ${upTo(asOf, 'c.created_at')}
          AND ${fixedBefore('c', 'c.period', 'c.created_at')}
      ) y GROUP BY y.branch_id, y.direction_id`;

    const key = (b: string, d: string | null) => `${b}|${d ?? ''}`;
    const income = new Map<string, PnlFacts['income'][number]>();
    const slot = (b: string, d: string | null) => {
      let r = income.get(key(b, d));
      if (!r) {
        r = {
          branchId: b,
          directionId: d,
          charged: '0.00',
          voucher: '0.00',
          discounts: '0.00',
          recalc: '0.00',
          other: '0.00',
          writeOff: '0.00',
          debt: '0.00',
          prior: '0.00',
        };
        income.set(key(b, d), r);
      }
      return r;
    };
    for (const r of charges) {
      const s = slot(r.branch_id, r.direction_id);
      s.charged = num(r.charged);
      s.voucher = num(r.voucher);
      s.discounts = num(r.discounts);
    }
    for (const r of adjustments) {
      const s = slot(r.branch_id, r.direction_id);
      if (r.kind.startsWith('RECALC_')) s.recalc = num(D(s.recalc).add(D(r.v)));
      else if (r.kind === 'WRITE_OFF') s.writeOff = num(D(s.writeOff).add(D(r.v)));
      else s.other = num(D(s.other).add(D(r.v)));
    }
    for (const r of debt) slot(r.branch_id, r.direction_id).debt = num(r.v);
    for (const r of prior) slot(r.branch_id, r.direction_id).prior = num(r.v);
    facts.income = [...income.values()];

    // ---- деньги (справочно): оплаты и выполненные возвраты месяца
    const mEnd = nextMonth(month);
    const paid = await db.$queryRaw<{ branch_id: string; v: Prisma.Decimal | null }[]>`
      SELECT p.branch_id, SUM(p.amount) AS v FROM payments p
      WHERE p.organization_id = ${organizationId}::uuid AND p.paid_on >= ${month}::date AND p.paid_on < ${mEnd}::date
        AND ${upTo(asOf, 'p.created_at')}
      GROUP BY p.branch_id`;
    const refunds = await db.$queryRaw<{ branch_id: string | null; v: Prisma.Decimal | null }[]>`
      SELECT r.branch_id, SUM(r.amount) AS v FROM refunds r
      WHERE r.organization_id = ${organizationId}::uuid AND r.status = 'DONE'
        AND ${enteredInMonth('r.completed_at', month)} AND ${upTo(asOf, 'r.completed_at')}
      GROUP BY r.branch_id`;
    const cash = new Map<string, PnlFacts['cash'][number]>();
    const cslot = (b: string | null) => {
      let r = cash.get(b ?? '');
      if (!r) {
        r = { branchId: b, paid: '0.00', refunds: '0.00' };
        cash.set(b ?? '', r);
      }
      return r;
    };
    for (const r of paid) cslot(r.branch_id).paid = num(r.v);
    for (const r of refunds) cslot(r.branch_id).refunds = num(r.v);
    facts.cash = [...cash.values()];

    // ---- расходы реестра (нетто со сторно) по периоду
    const exp = await db.$queryRaw<
      { branch_id: string | null; is_payroll: boolean; v: Prisma.Decimal | null }[]
    >`
      SELECT e.branch_id, e.is_payroll, SUM(e.amount) AS v FROM expenses e
      WHERE e.organization_id = ${organizationId}::uuid AND e.period = ${month}::date
        AND ${upTo(asOf, 'e.created_at')}
      GROUP BY e.branch_id, e.is_payroll`;
    facts.expenses = exp.map((r) => ({
      branchId: r.branch_id,
      isPayroll: r.is_payroll,
      amount: num(r.v),
    }));

    // ---- ФОТ: только проведённый расчёт (период APPROVED/PAID на момент среза), ТЗ 2.5.16
    const period = await db.payrollPeriod.findUnique({
      where: {
        organizationId_month: { organizationId, month: new Date(`${month}T00:00:00.000Z`) },
      },
      select: { status: true, approvedAt: true, currentRunId: true },
    });
    if (period) {
      const posted =
        (period.status === 'APPROVED' || period.status === 'PAID') &&
        !!period.currentRunId &&
        (!asOf || (period.approvedAt !== null && period.approvedAt <= asOf));
      if (posted) {
        const [agg] = await db.$queryRaw<{ accrued: Prisma.Decimal | null }[]>`
          SELECT SUM(s.accrued) AS accrued FROM payroll_statements s
          WHERE s.run_id = ${period.currentRunId}::uuid AND s.organization_id = ${organizationId}::uuid`;
        const [tax] = await db.$queryRaw<{ v: Prisma.Decimal | null }[]>`
          SELECT SUM(l.amount) AS v FROM payroll_lines l JOIN payroll_statements s ON s.id = l.statement_id
          WHERE s.run_id = ${period.currentRunId}::uuid AND s.organization_id = ${organizationId}::uuid
            AND l.block = 'TAX' AND l.basis->>'payer' = 'EMPLOYER' AND l.amount IS NOT NULL`;
        const accrued = num(agg?.accrued);
        const taxes = num(tax?.v);
        facts.fot = {
          status: 'POSTED',
          periodStatus: period.status,
          accrued,
          employerTaxes: taxes,
          total: money(D(accrued).add(D(taxes))),
          approvedAt: period.approvedAt?.toISOString() ?? null,
        };
      } else {
        facts.fot = {
          status: 'NOT_POSTED',
          periodStatus:
            asOf && period.approvedAt && period.approvedAt > asOf ? 'ON_APPROVAL' : period.status,
          accrued: '0.00',
          employerTaxes: '0.00',
          total: '0.00',
          approvedAt: null,
        };
      }
    }

    // ---- положительные остатки лицевых счетов (справочно, не доход; ТЗ 2.5.16)
    const [bal] = await db.$queryRaw<{ v: Prisma.Decimal | null }[]>`
      WITH ${this.core.ledgerSql(asOf)}
      SELECT SUM(GREATEST(f.paid - f.allocated - f.refunded + f.acc, 0)) AS v
      FROM fin f JOIN children ch ON ch.id = f.child_id
      WHERE ch.organization_id = ${organizationId}::uuid`;
    facts.positiveBalances = num(bal?.v);
    return facts;
  }
}
