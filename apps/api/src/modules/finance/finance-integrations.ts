import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PERMISSIONS, type ChildFinanceSummary } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import {
  BranchFinanceRegistry,
  type BranchFinanceMetrics,
} from '../branches/branch-finance.registry.js';
import { ClientWorkService } from '../children-parents/client-work/client-work.service.js';
import { ChildIntegrationsRegistry } from '../children-parents/shared/child-integrations.registry.js';
import { DebtorsService } from './debtors.service.js';
import { monthStart } from './domain/billing.js';
import { D, maxD, money, ZERO } from './domain/money.js';
import { FinanceCore } from './finance-core.js';

/**
 * Подключение финансов к готовым модулям через их реестры интеграций (ADR-016, ADR-021):
 * карточка и реестр детей, задолженность семьи, выручка и долг филиала, «Зона риска».
 * Данные раскрываются только при праве `finance.read` в области ребёнка/филиала.
 */
@Injectable()
export class FinanceIntegrations implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly debtors: DebtorsService,
    private readonly children: ChildIntegrationsRegistry,
    private readonly branches: BranchFinanceRegistry,
    private readonly clientWork: ClientWorkService,
  ) {}

  onModuleInit() {
    this.children.registerFinance({
      forChildren: (ctx, ids) => this.childFinance(ctx, ids),
      debtorIds: (ctx) => this.debtorIds(ctx),
    });
    this.branches.register({
      metrics: (ctx, ids, from, to) => this.branchMetrics(ctx, ids, from, to),
    });
    // ТЗ 2.4.2: неоплаченные начисления на 16-е число (порог — настройка) и просроченное обещание.
    this.clientWork.registerRiskSource('UNPAID_CHARGES', async (childId) => {
      const child = await this.prisma.child.findUnique({
        where: { id: childId },
        select: { organizationId: true },
      });
      const settings = child
        ? await this.prisma.organizationRiskSettings.findUnique({
            where: { organizationId: child.organizationId },
          })
        : null;
      return this.debtors.unpaidRisk(childId, settings?.unpaidCheckDayOfMonth ?? 16);
    });
    this.clientWork.registerRiskSource('OVERDUE_PROMISED_PAYMENT', (childId) =>
      this.debtors.promiseRisk(childId),
    );
  }

  private async childFinance(
    ctx: AccessContext,
    ids: string[],
  ): Promise<Map<string, ChildFinanceSummary> | null> {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope || !ids.length) return scope ? new Map() : null;
    const inScope = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT ch.id FROM children ch WHERE ch.id IN (${Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`))}) AND ${scope}`;
    const rows = await this.prisma.$queryRaw<
      {
        child_id: string;
        debt: Prisma.Decimal;
        balance: Prisma.Decimal;
        reserved: Prisma.Decimal;
      }[]
    >`
      WITH ${this.core.ledgerSql(null)}
      SELECT f.child_id, f.debt, f.paid - f.allocated - f.refunded + f.acc AS balance, f.reserved
      FROM fin f WHERE f.child_id IN (${Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`))})`;
    const byId = new Map(rows.map((r) => [r.child_id, r]));
    const out = new Map<string, ChildFinanceSummary>();
    for (const { id } of inScope) {
      const r = byId.get(id);
      const debt = D(r?.debt);
      const balance = D(r?.balance);
      const available = maxD(balance.sub(D(r?.reserved)), ZERO);
      out.set(id, {
        debt: money(debt),
        accountBalance: money(balance),
        // К оплате: долг за вычетом доступного остатка (зачёт — только явным действием).
        amountDue: money(maxD(debt.sub(available), ZERO)),
      });
    }
    return out;
  }

  private async debtorIds(ctx: AccessContext): Promise<string[] | null> {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope) return null;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH ${this.core.ledgerSql(null)}
      SELECT ch.id FROM fin f JOIN children ch ON ch.id = f.child_id WHERE f.debt > 0 AND ${scope}`;
    return rows.map((r) => r.id);
  }

  /** Филиал: начислено за период (доход по методу начисления) и текущая задолженность. */
  private async branchMetrics(ctx: AccessContext, ids: string[], from: string, to: string) {
    if (!ids.length) return new Map<string, BranchFinanceMetrics>();
    const branches = await this.prisma.branch.findMany({
      where: { id: { in: ids } },
      select: { id: true, organizationId: true },
    });
    const visible = branches.filter((b) =>
      ctx.canAccess(PERMISSIONS.FINANCE_READ, { organizationId: b.organizationId, branchId: b.id }),
    );
    if (!visible.length) return null;
    const list = Prisma.join(visible.map((b) => Prisma.sql`${b.id}::uuid`));
    const rows = await this.prisma.$queryRaw<
      { branch_id: string; revenue: Prisma.Decimal | null; debt: Prisma.Decimal | null }[]
    >`
      SELECT c.branch_id,
        SUM(CASE WHEN c.period BETWEEN ${monthStart(from)}::date AND ${to}::date THEN c.amount + COALESCE(j.s, 0) ELSE 0 END) AS revenue,
        SUM(GREATEST(c.amount + COALESCE(j.s, 0) - COALESCE(a.s, 0), 0)) AS debt
      FROM charges c
      LEFT JOIN (SELECT charge_id, SUM(amount) s FROM charge_adjustments GROUP BY charge_id) j ON j.charge_id = c.id
      LEFT JOIN (SELECT charge_id, SUM(amount) s FROM payment_allocations WHERE revoked_at IS NULL GROUP BY charge_id) a ON a.charge_id = c.id
      WHERE c.branch_id IN (${list})
      GROUP BY c.branch_id`;
    const byId = new Map(rows.map((r) => [r.branch_id, r]));
    return new Map(
      visible.map((b) => [
        b.id,
        { revenue: money(byId.get(b.id)?.revenue ?? 0), debt: money(byId.get(b.id)?.debt ?? 0) },
      ]),
    );
  }
}
