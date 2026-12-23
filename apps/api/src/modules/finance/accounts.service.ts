import { Injectable } from '@nestjs/common';
import {
  CHILD_STATUS_LABELS,
  PERMISSIONS,
  type AccountEntry,
  type AccountListItem,
  type AccountStatement,
  type AccountSummary,
  type ObligationRow,
  type ObligationStatus,
  type StatementMonth,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { renderTablePdf } from '../document-templates/pdf-renderer.js';
import { D, Decimal, ZERO, money } from './domain/money.js';
import { FinanceCore, childView, dateOnly, today, ym } from './finance-core.js';

interface LedgerEvent {
  at: Date;
  order: number;
  entry: Omit<AccountEntry, 'debtAfter' | 'balanceAfter' | 'at'> & {
    debtDelta: string;
    balanceDelta: string;
  };
}

const fmt = (s: string) =>
  new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2 }).format(Number(s));

/**
 * Единый лицевой счёт ребёнка (ТЗ 2.2.11–2.2.12): один на ребёнка, без отдельного счёта родителя,
 * депозита или «переплат». Остаток и долг выводятся из журнала операций.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
  ) {}

  async summary(ctx: AccessContext, childId: string): Promise<AccountSummary> {
    const child = await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, childId);
    const [t, states, version] = await Promise.all([
      this.core.accountTotals(this.prisma, childId),
      this.core.chargeStates(this.prisma, { childId }),
      this.core.accountVersion(this.prisma, childId),
    ]);
    const titles = await this.prisma.charge.findMany({
      where: { id: { in: states.filter((s) => s.remaining.gt(0)).map((s) => s.id) } },
      select: { id: true, tariff: { select: { name: true } } },
    });
    const tm = new Map(titles.map((x) => [x.id, x.tariff.name]));
    return {
      childId,
      organizationId: child.organizationId,
      balance: money(t.balance),
      reserved: money(t.reserved),
      available: money(t.available),
      debt: money(t.debt),
      charged: money(t.charged),
      adjusted: money(t.adjusted),
      paid: money(t.paid),
      refunded: money(t.refunded),
      openCharges: states
        .filter((s) => s.remaining.gt(0))
        .map((s) => ({
          id: s.id,
          number: s.number,
          period: ym(s.period),
          title: tm.get(s.id) ?? '',
          remaining: money(s.remaining),
        })),
      version,
    };
  }

  /** Финансовая история ребёнка: каждая операция с долгом и остатком после неё. */
  async history(ctx: AccessContext, childId: string): Promise<AccountEntry[]> {
    await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, childId);
    return this.timeline(childId);
  }

  private async timeline(childId: string): Promise<AccountEntry[]> {
    const [charges, adjustments, payments, allocations, refunds, accAdj] = await Promise.all([
      this.prisma.charge.findMany({
        where: { childId },
        include: { tariff: { select: { name: true } } },
      }),
      this.prisma.chargeAdjustment.findMany({
        where: { childId },
        include: { charge: { select: { number: true } } },
      }),
      this.prisma.payment.findMany({
        where: { childId },
        include: { method: { select: { name: true } } },
      }),
      this.prisma.paymentAllocation.findMany({
        where: { childId },
        include: { charge: { select: { number: true } }, payment: { select: { number: true } } },
      }),
      this.prisma.refund.findMany({ where: { childId, status: 'DONE' } }),
      this.prisma.accountAdjustment.findMany({ where: { childId } }),
    ]);
    const users = await this.core.users([
      ...charges.map((x) => x.createdById),
      ...adjustments.map((x) => x.createdById),
      ...payments.map((x) => x.createdById),
      ...allocations.flatMap((x) => [x.createdById, x.revokedById]),
      ...refunds.map((x) => x.completedById),
      ...accAdj.map((x) => x.createdById),
    ]);
    const u = (id: string | null) => (id ? (users.get(id) ?? null) : null);
    const events: LedgerEvent[] = [];
    const neg = (d: Decimal) => money(d.neg());
    for (const c of charges)
      events.push({
        at: c.createdAt,
        order: 0,
        entry: {
          kind: 'CHARGE',
          ref: { type: 'charge', id: c.id, number: c.number },
          description:
            c.kind === 'TRIAL'
              ? `Пробное занятие: ${c.tariff.name}`
              : `Начисление ${c.tariff.name} за ${ym(c.period)}`,
          debtDelta: money(c.amount),
          balanceDelta: '0.00',
          author: u(c.createdById),
        },
      });
    for (const a of adjustments)
      events.push({
        at: a.createdAt,
        order: 1,
        entry: {
          kind: 'ADJUSTMENT',
          ref: { type: 'adjustment', id: a.id, number: a.number },
          description: `${a.reason} (начисление ${a.charge.number})`,
          debtDelta: money(a.amount),
          balanceDelta: '0.00',
          author: u(a.createdById),
        },
      });
    for (const p of payments)
      events.push({
        at: p.createdAt,
        order: 2,
        entry: {
          kind: 'PAYMENT',
          ref: { type: 'payment', id: p.id, number: p.number },
          description: `Оплата (${p.method.name}) от ${dateOnly(p.paidOn)}`,
          debtDelta: '0.00',
          balanceDelta: money(p.amount),
          author: u(p.createdById),
        },
      });
    for (const a of allocations) {
      events.push({
        at: a.createdAt,
        order: 3,
        entry: {
          kind: 'ALLOCATION',
          ref: { type: 'allocation', id: a.id, number: a.charge.number },
          description: a.automatic
            ? `Автозачёт остатка в ${a.charge.number}`
            : a.source === 'BALANCE'
              ? `Зачёт остатка лицевого счёта в ${a.charge.number}`
              : `Распределение оплаты ${a.payment?.number ?? ''} в ${a.charge.number}`,
          debtDelta: neg(a.amount),
          balanceDelta: neg(a.amount),
          author: u(a.createdById),
        },
      });
      if (a.revokedAt)
        events.push({
          at: a.revokedAt,
          order: 1.5,
          entry: {
            kind: 'ALLOCATION_REVOKED',
            ref: { type: 'allocation', id: a.id, number: a.charge.number },
            description: `Отзыв распределения ${a.charge.number}: ${a.revokeReason ?? ''}`,
            debtDelta: money(a.amount),
            balanceDelta: money(a.amount),
            author: u(a.revokedById),
          },
        });
    }
    for (const r of refunds)
      events.push({
        at: r.completedAt as Date,
        order: 4,
        entry: {
          kind: 'REFUND',
          ref: { type: 'refund', id: r.id, number: r.number },
          description: `Возврат выполнен: ${r.reason}`,
          debtDelta: '0.00',
          balanceDelta: neg(r.amount),
          author: u(r.completedById),
        },
      });
    for (const a of accAdj)
      events.push({
        at: a.createdAt,
        order: 5,
        entry: {
          kind: 'ACCOUNT_ADJUSTMENT',
          ref: { type: 'account_adjustment', id: a.id, number: a.number },
          description: `Корректировка лицевого счёта: ${a.reason}`,
          debtDelta: '0.00',
          balanceDelta: money(a.amount),
          author: u(a.createdById),
        },
      });
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order);
    let debt = ZERO;
    let balance = ZERO;
    return events.map((e) => {
      debt = debt.add(D(e.entry.debtDelta));
      balance = balance.add(D(e.entry.balanceDelta));
      return {
        ...e.entry,
        at: e.at.toISOString(),
        debtAfter: money(debt),
        balanceAfter: money(balance),
      };
    });
  }

  /** Выписка для родителя: помесячно начислено, перерасчёты, оплачено, возвраты, долг и остаток. */
  async statement(
    ctx: AccessContext,
    childId: string,
    from?: string,
    to?: string,
  ): Promise<AccountStatement> {
    const child = await this.core.childInScope(ctx, PERMISSIONS.FINANCE_READ, childId);
    const entries = await this.timeline(childId);
    const end = to ?? today();
    const start = from ?? entries[0]?.at.slice(0, 10) ?? end;
    const months = new Map<string, StatementMonth>();
    let opening = { debt: '0.00', balance: '0.00' };
    let closing = { debt: '0.00', balance: '0.00' };
    for (const e of entries) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(
        new Date(e.at),
      );
      if (day < start) {
        opening = { debt: e.debtAfter, balance: e.balanceAfter };
        closing = opening;
        continue;
      }
      if (day > end) break;
      const m = day.slice(0, 7);
      const row =
        months.get(m) ??
        ({
          month: m,
          charged: '0.00',
          recalculated: '0.00',
          paid: '0.00',
          refunded: '0.00',
          closingDebt: '0',
          closingBalance: '0',
        } as StatementMonth);
      if (e.kind === 'CHARGE') row.charged = money(D(row.charged).add(D(e.debtDelta)));
      if (e.kind === 'ADJUSTMENT')
        row.recalculated = money(D(row.recalculated).sub(D(e.debtDelta)));
      if (e.kind === 'PAYMENT') row.paid = money(D(row.paid).add(D(e.balanceDelta)));
      if (e.kind === 'REFUND') row.refunded = money(D(row.refunded).sub(D(e.balanceDelta)));
      row.closingDebt = e.debtAfter;
      row.closingBalance = e.balanceAfter;
      months.set(m, row);
      closing = { debt: e.debtAfter, balance: e.balanceAfter };
    }
    return {
      child: childView(child),
      from: start,
      to: end,
      months: [...months.values()],
      opening,
      closing,
      generatedAt: new Date().toISOString(),
    };
  }

  async statementPdf(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    from: string | undefined,
    to: string | undefined,
    client: ClientInfo,
  ) {
    const s = await this.statement(ctx, childId, from, to);
    const child = await this.prisma.child.findUniqueOrThrow({
      where: { id: childId },
      select: { organizationId: true },
    });
    const buffer = await renderTablePdf({
      title: 'Выписка по лицевому счёту',
      lines: [
        `Ребёнок: ${s.child.fullName} (${s.child.code})`,
        `Период: ${s.from} — ${s.to}`,
        `На начало: задолженность ${fmt(s.opening.debt)} ₸, остаток ${fmt(s.opening.balance)} ₸`,
        `На конец: задолженность ${fmt(s.closing.debt)} ₸, остаток ${fmt(s.closing.balance)} ₸`,
      ],
      header: ['Месяц', 'Начислено', 'Перерасчёты', 'Оплачено', 'Возвраты', 'Долг', 'Остаток'],
      rows: s.months.map((m) => [
        m.month,
        fmt(m.charged),
        fmt(m.recalculated),
        fmt(m.paid),
        fmt(m.refunded),
        fmt(m.closingDebt),
        fmt(m.closingBalance),
      ]),
      numeric: [1, 2, 3, 4, 5, 6],
      footer: `IZUMRUD · сформировано ${new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}`,
    });
    await this.audit.record({
      actorUserId: user.id,
      action: 'finance.statement_generated',
      entityType: 'Child',
      entityId: childId,
      organizationId: child.organizationId,
      data: { from: s.from, to: s.to },
      client,
    });
    return { buffer, fileName: `vypiska-${s.child.code}-${s.to}.pdf` };
  }

  /** Реестр лицевых счетов: единый баланс (без отдельной категории «Переплаты»). */
  async list(
    ctx: AccessContext,
    q: { branchId?: string; search?: string; nonZero?: boolean; page?: number; pageSize?: number },
  ) {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope) throw AppException.forbidden();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
    const where: Prisma.Sql[] = [scope, this.core.searchClause(q.search, 'ch')];
    if (q.branchId)
      where.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`,
      );
    // Условия только по ребёнку сужают и журнал `fin` (до фильтра по показателям счёта).
    const childFilter = this.core.childLedgerFilter(where);
    if (q.nonZero)
      where.push(
        Prisma.sql`(f.paid - f.allocated - f.refunded + f.acc <> 0 OR f.debt <> 0 OR f.reserved <> 0)`,
      );
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        balance: Prisma.Decimal;
        reserved: Prisma.Decimal;
        debt: Prisma.Decimal;
        total: bigint;
        t_balance: Prisma.Decimal;
        t_reserved: Prisma.Decimal;
      }[]
    >`
      WITH ${this.core.ledgerSql(null, childFilter)}
      SELECT ch.id, f.paid - f.allocated - f.refunded + f.acc AS balance, f.reserved, f.debt,
             COUNT(*) OVER () AS total,
             SUM(f.paid - f.allocated - f.refunded + f.acc) OVER () AS t_balance,
             SUM(f.reserved) OVER () AS t_reserved
      FROM fin f JOIN children ch ON ch.id = f.child_id
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY (f.paid - f.allocated - f.refunded + f.acc) DESC, ch.search_name
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const items = await this.hydrate(rows.map((r) => r.id));
    return {
      items: rows.map((r): AccountListItem => {
        const balance = D(r.balance);
        const reserved = D(r.reserved);
        const it = items.get(r.id)!;
        return {
          child: it.child,
          branch: it.branch,
          balance: money(balance),
          reserved: money(reserved),
          available: money(balance.sub(reserved).gt(0) ? balance.sub(reserved) : 0),
          debt: money(r.debt),
        };
      }),
      total: rows[0] ? Number(rows[0].total) : 0,
      page,
      pageSize,
      totals: {
        balance: money(rows[0]?.t_balance ?? 0),
        reserved: money(rows[0]?.t_reserved ?? 0),
      },
    };
  }

  /**
   * «Обязательства перед клиентами» (ТЗ 2.2.12): отчисленные/архивные дети с положительным
   * остатком или возвратом. Остаток не сгорает и не списывается по давности.
   */
  async obligations(
    ctx: AccessContext,
    q: {
      branchId?: string;
      from?: string;
      to?: string;
      status?: ObligationStatus;
      search?: string;
    },
  ): Promise<{ items: ObligationRow[]; total: string }> {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope) throw AppException.forbidden();
    const where: Prisma.Sql[] = [
      scope,
      this.core.searchClause(q.search, 'ch'),
      Prisma.sql`ch.status IN ('EXPELLED', 'ARCHIVED')`,
    ];
    if (q.branchId)
      where.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`,
      );
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        balance: Prisma.Decimal;
        reserved: Prisma.Decimal;
        refunded: Prisma.Decimal;
        expelled_on: Date | null;
      }[]
    >`
      WITH ${this.core.ledgerSql(null, this.core.childLedgerFilter(where))}
      SELECT ch.id, f.paid - f.allocated - f.refunded + f.acc AS balance, f.reserved, f.refunded,
             (SELECT MAX(e.expelled_on) FROM child_expulsions e WHERE e.child_id = ch.id) AS expelled_on
      FROM fin f JOIN children ch ON ch.id = f.child_id
      WHERE ${Prisma.join(where, ' AND ')}
        AND (f.paid - f.allocated - f.refunded + f.acc > 0 OR f.refunded > 0)`;
    const filtered = rows
      .map((r) => {
        const balance = D(r.balance);
        const reserved = D(r.reserved);
        const status: ObligationStatus = reserved.gt(0)
          ? 'REFUND_REQUESTED'
          : balance.gt(0)
            ? 'AVAILABLE'
            : 'REFUNDED';
        return {
          r,
          balance,
          reserved,
          status,
          expelled: r.expelled_on ? dateOnly(r.expelled_on) : null,
        };
      })
      .filter((x) => !q.status || x.status === q.status)
      .filter((x) => !q.from || (x.expelled !== null && x.expelled >= q.from))
      .filter((x) => !q.to || (x.expelled !== null && x.expelled <= q.to));
    const hydrated = await this.hydrate(filtered.map((x) => x.r.id));
    return {
      items: filtered.map((x) => {
        const h = hydrated.get(x.r.id)!;
        return {
          child: h.child,
          branch: h.branch,
          expelledOn: x.expelled,
          balance: money(x.balance),
          reserved: money(x.reserved),
          refunded: money(x.r.refunded),
          status: x.status,
        };
      }),
      total: money(filtered.reduce((a, x) => a.add(x.balance), ZERO)),
    };
  }

  /** Ручная корректировка лицевого счёта: автор и причина обязательны (ТЗ 2.2.11). */
  async adjustAccount(
    ctx: AccessContext,
    user: RequestUser,
    childId: string,
    dto: { amount: string; direction: 'CREDIT' | 'DEBIT'; reason: string; requestKey: string },
    client: ClientInfo,
  ) {
    const child = await this.core.childInScope(ctx, PERMISSIONS.FINANCE_RECALC_APPROVE, childId);
    const reason = dto.reason?.trim();
    if (!reason)
      throw AppException.validation([{ field: 'reason', messages: ['Укажите причину'] }]);
    let amount: Decimal;
    try {
      amount = D(dto.amount.replace(',', '.'));
    } catch {
      throw AppException.validation([{ field: 'amount', messages: ['Некорректная сумма'] }]);
    }
    if (amount.lte(0) || amount.decimalPlaces() > 2)
      throw AppException.validation([
        { field: 'amount', messages: ['Сумма больше нуля, до 2 знаков'] },
      ]);
    const signed = dto.direction === 'DEBIT' ? amount.neg() : amount;
    return this.prisma.$transaction(async (tx) => {
      await this.core.lockChild(tx, childId);
      const existing = await tx.accountAdjustment.findUnique({
        where: { requestKey: dto.requestKey },
      });
      if (existing) return { id: existing.id, number: existing.number, duplicate: true };
      if (signed.lt(0)) {
        const t = await this.core.accountTotals(tx, childId);
        if (amount.gt(t.available))
          throw AppException.badRequest(
            `Списать со счёта можно не больше доступного остатка (${money(t.available)} ₸)`,
          );
      }
      const row = await tx.accountAdjustment.create({
        data: {
          organizationId: child.organizationId,
          branchId: child.branchIds[0] ?? null,
          childId,
          amount: signed,
          reason,
          requestKey: dto.requestKey,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.account_adjusted',
          entityType: 'Child',
          entityId: childId,
          organizationId: child.organizationId,
          data: { number: row.number, amount: money(signed), reason },
          client,
        },
        tx,
      );
      return { id: row.id, number: row.number, duplicate: false };
    });
  }

  /**
   * Обработка отчислений модулем «Финансы» (ТЗ 2.1.8, 2.2.12): фиксируются остаток и долг на
   * момент обработки; деньги не двигаются (остаток остаётся на счёте ребёнка, долг — в карточке).
   * Перерасчёт неиспользованной части месяца — по заявлению (правило не утверждено).
   */
  async processExpulsions() {
    const pending = await this.prisma.childExpulsion.findMany({
      where: { financeStatus: 'PENDING_FINANCE_MODULE' },
      select: { id: true, childId: true, organizationId: true, branchId: true, expelledOn: true },
      take: 200,
    });
    for (const e of pending) {
      const t = await this.core.accountTotals(this.prisma, e.childId);
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.childExpulsion.updateMany({
          where: { id: e.id, financeStatus: 'PENDING_FINANCE_MODULE' },
          data: { financeStatus: 'PROCESSED' },
        });
        if (updated.count === 0) return;
        await this.audit.record(
          {
            actorUserId: null,
            action: 'finance.expulsion_processed',
            entityType: 'Child',
            entityId: e.childId,
            organizationId: e.organizationId,
            branchId: e.branchId,
            data: {
              expulsionId: e.id,
              expelledOn: dateOnly(e.expelledOn),
              balance: money(t.balance),
              debt: money(t.debt),
              note: 'Остаток сохраняется на лицевом счёте; долг сохраняется до погашения или списания',
            },
          },
          tx,
        );
      });
    }
    return { processed: pending.length };
  }

  private async hydrate(ids: string[]) {
    const rows = await this.prisma.child.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        lastName: true,
        firstName: true,
        middleName: true,
        code: true,
        status: true,
        branches: {
          select: { branch: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'asc' },
          take: 1,
        },
      },
    });
    return new Map(
      rows.map((c) => [
        c.id,
        {
          child: { ...childView(c), status: CHILD_STATUS_LABELS[c.status] ? c.status : c.status },
          branch: c.branches[0]?.branch ?? null,
        },
      ]),
    );
  }
}
