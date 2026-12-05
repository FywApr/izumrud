import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type PeriodView,
  type ReconciliationResult,
  type ReconciliationRow,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import type { ClientInfo, RequestUser } from '../../common/http/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { AuditService } from '../audit/audit.service.js';
import { addDays, monthEnd, monthStart, prevMonth } from './domain/billing.js';
import { D, ZERO, money } from './domain/money.js';
import {
  FinanceCore,
  asDate,
  childView,
  currentMonth,
  endOfDayInstant,
  person,
  today,
  ym,
} from './finance-core.js';

export interface ReconciliationScope {
  organizationId?: string;
  branchId?: string;
  childId?: string;
  from: string;
  to: string;
}

interface FinRow {
  child_id: string;
  debt: Prisma.Decimal;
  balance: Prisma.Decimal;
  reserved: Prisma.Decimal;
}
interface FlowRow {
  child_id: string;
  charged: Prisma.Decimal;
  adjusted: Prisma.Decimal;
  paid: Prisma.Decimal;
  refunded: Prisma.Decimal;
  acc: Prisma.Decimal;
}

/**
 * Финансовая сверка (ТЗ 2.2.11): «начислено − перерасчёты − оплачено = долг − остаток» на
 * сопоставимых данных периода с учётом входящих остатков:
 *   (долг − остаток)на начало + начислено + корректировки(со знаком) − оплачено + возвращено
 *   − корректировки лицевого счёта = (долг − остаток)на конец.
 * Левая часть — из потоков операций за период, правая — из состояния на конец периода (долг по
 * начислениям, остаток по оплатам и распределениям). Расхождения показываются и не исправляются
 * скрытыми проводками.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly audit: AuditService,
  ) {}

  async run(ctx: AccessContext | null, q: ReconciliationScope): Promise<ReconciliationResult> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from) || !/^\d{4}-\d{2}-\d{2}$/.test(q.to) || q.to < q.from)
      throw AppException.validation([{ field: 'to', messages: ['Некорректный период'] }]);
    const where: Prisma.Sql[] = [];
    if (ctx) {
      const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_REPORTS_READ, 'ch');
      if (!scope) throw AppException.forbidden();
      where.push(scope);
    }
    if (q.organizationId) where.push(Prisma.sql`ch.organization_id = ${q.organizationId}::uuid`);
    if (q.branchId)
      where.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`,
      );
    if (q.childId) where.push(Prisma.sql`ch.id = ${q.childId}::uuid`);
    const filter = where.length ? Prisma.join(where, ' AND ') : Prisma.sql`TRUE`;
    const start = endOfDayInstant(addDays(q.from, -1));
    const end = endOfDayInstant(q.to);

    const state = (asOf: Date) => this.prisma.$queryRaw<FinRow[]>`
      WITH ${this.core.ledgerSql(asOf)}
      SELECT f.child_id, f.debt, f.paid - f.allocated - f.refunded + f.acc AS balance, f.reserved
      FROM fin f JOIN children ch ON ch.id = f.child_id WHERE ${filter}`;
    const [opening, closing, flows, broken] = await Promise.all([
      state(start),
      state(end),
      this.prisma.$queryRaw<FlowRow[]>`
        SELECT u.child_id, SUM(charged) AS charged, SUM(adjusted) AS adjusted, SUM(paid) AS paid,
               SUM(refunded) AS refunded, SUM(acc) AS acc
        FROM (
          SELECT child_id, amount AS charged, 0::numeric AS adjusted, 0::numeric AS paid, 0::numeric AS refunded, 0::numeric AS acc
            FROM charges WHERE created_at > ${start} AND created_at <= ${end}
          UNION ALL SELECT child_id, 0, amount, 0, 0, 0 FROM charge_adjustments WHERE created_at > ${start} AND created_at <= ${end}
          UNION ALL SELECT child_id, 0, 0, amount, 0, 0 FROM payments WHERE created_at > ${start} AND created_at <= ${end}
          UNION ALL SELECT child_id, 0, 0, 0, amount, 0 FROM refunds
            WHERE child_id IS NOT NULL AND status = 'DONE' AND completed_at > ${start} AND completed_at <= ${end}
          UNION ALL SELECT child_id, 0, 0, 0, 0, amount FROM account_adjustments WHERE created_at > ${start} AND created_at <= ${end}
        ) u JOIN children ch ON ch.id = u.child_id
        WHERE ${filter}
        GROUP BY u.child_id`,
      // Нарушения инвариантов (на конец периода): распределено больше итога начисления.
      this.prisma.$queryRaw<{ child_id: string; number: string }[]>`
        WITH ${this.core.ledgerSql(end)}
        SELECT fc.child_id, c.number FROM fin_charges fc JOIN charges c ON c.id = fc.id
        JOIN children ch ON ch.id = fc.child_id WHERE fc.paid > fc.net AND ${filter}`,
    ]);

    const ids = new Set([...opening, ...closing, ...flows].map((r) => r.child_id));
    const om = new Map(opening.map((r) => [r.child_id, r]));
    const cm = new Map(closing.map((r) => [r.child_id, r]));
    const fm = new Map(flows.map((r) => [r.child_id, r]));
    const issuesByChild = new Map<string, string[]>();
    for (const b of broken)
      issuesByChild.set(b.child_id, [
        ...(issuesByChild.get(b.child_id) ?? []),
        `Распределено больше итога начисления ${b.number}`,
      ]);

    let tot = { charged: ZERO, adjusted: ZERO, paid: ZERO, refunded: ZERO, acc: ZERO };
    let o = { debt: ZERO, balance: ZERO };
    let c = { debt: ZERO, balance: ZERO };
    const rows: (ReconciliationRow & { childId: string })[] = [];
    for (const id of ids) {
      const op = om.get(id);
      const cl = cm.get(id);
      const fl = fm.get(id);
      const openDiff = D(op?.debt).sub(D(op?.balance));
      const left = openDiff
        .add(D(fl?.charged))
        .add(D(fl?.adjusted))
        .sub(D(fl?.paid))
        .add(D(fl?.refunded))
        .sub(D(fl?.acc));
      const right = D(cl?.debt).sub(D(cl?.balance));
      const issues = [...(issuesByChild.get(id) ?? [])];
      if (D(cl?.balance).lt(0))
        issues.push(`Отрицательный остаток лицевого счёта: ${money(D(cl?.balance))}`);
      if (D(cl?.reserved).gt(D(cl?.balance).gt(0) ? D(cl?.balance) : ZERO))
        issues.push('Резерв возвратов больше остатка лицевого счёта');
      if (!left.eq(right)) issues.push(`Расхождение ${money(left.sub(right))} ₸`);
      tot = {
        charged: tot.charged.add(D(fl?.charged)),
        adjusted: tot.adjusted.add(D(fl?.adjusted)),
        paid: tot.paid.add(D(fl?.paid)),
        refunded: tot.refunded.add(D(fl?.refunded)),
        acc: tot.acc.add(D(fl?.acc)),
      };
      o = { debt: o.debt.add(D(op?.debt)), balance: o.balance.add(D(op?.balance)) };
      c = { debt: c.debt.add(D(cl?.debt)), balance: c.balance.add(D(cl?.balance)) };
      if (issues.length)
        rows.push({
          childId: id,
          child: { id, fullName: '', code: '' },
          opening: money(openDiff),
          left: money(left),
          right: money(right),
          difference: money(left.sub(right)),
          issues,
        });
    }
    const children = await this.prisma.child.findMany({
      where: { id: { in: rows.map((r) => r.childId) } },
      select: { id: true, lastName: true, firstName: true, middleName: true, code: true },
    });
    const chm = new Map(children.map((x) => [x.id, childView(x)]));
    const left = o.debt
      .sub(o.balance)
      .add(tot.charged)
      .add(tot.adjusted)
      .sub(tot.paid)
      .add(tot.refunded)
      .sub(tot.acc);
    const right = c.debt.sub(c.balance);
    return {
      scope: {
        organizationId: q.organizationId ?? null,
        branchId: q.branchId ?? null,
        childId: q.childId ?? null,
      },
      from: q.from,
      to: q.to,
      flows: {
        charged: money(tot.charged),
        // Перерасчёты показываются положительным числом уменьшения (со знаком — в журнале).
        adjusted: money(tot.adjusted.neg()),
        paid: money(tot.paid),
        refunded: money(tot.refunded),
        accountAdjusted: money(tot.acc),
      },
      opening: { debt: money(o.debt), balance: money(o.balance) },
      closing: { debt: money(c.debt), balance: money(c.balance) },
      left: money(left),
      right: money(right),
      difference: money(left.sub(right)),
      balanced: left.eq(right) && rows.length === 0,
      issues: rows.map(({ childId, ...r }) => ({ ...r, child: chm.get(childId) ?? r.child })),
      checkedChildren: ids.size,
    };
  }

  // -------------------------------------------------------------------------
  // Расчётные периоды (ТЗ 2.2.4)
  // -------------------------------------------------------------------------
  async periods(ctx: AccessContext, organizationId: string): Promise<PeriodView[]> {
    if (
      !ctx.canAccess(PERMISSIONS.FINANCE_READ, { organizationId }) &&
      !ctx.canAccess(PERMISSIONS.FINANCE_PERIOD_CLOSE, { organizationId })
    )
      throw AppException.forbidden();
    const rows = await this.prisma.financePeriod.findMany({
      where: { organizationId },
      include: { closedBy: person },
      orderBy: { month: 'desc' },
    });
    const byMonth = new Map(rows.map((r) => [ym(r.month), r]));
    const out: PeriodView[] = [];
    let m = currentMonth();
    for (let i = 0; i < 12; i++) {
      const r = byMonth.get(m.slice(0, 7));
      const report = r?.closeReport as { flows?: PeriodView['totals'] } | null;
      out.push({
        month: m.slice(0, 7),
        status: r?.status ?? 'OPEN',
        closedAt: r?.closedAt?.toISOString() ?? null,
        closedBy: r?.closedBy ?? null,
        totals: report?.flows
          ? {
              charged: report.flows.charged,
              adjusted: report.flows.adjusted,
              paid: report.flows.paid,
              refunded: report.flows.refunded,
            }
          : null,
      });
      m = prevMonth(m);
    }
    return out;
  }

  /**
   * Закрытие месяца — ручное защищённое действие после сверки. Только прошедший месяц;
   * при расхождениях закрытие не выполняется (без скрытых исправлений). Дополнительные
   * процедуры, подписи и сроки заказчиком не утверждены (Q-FIN-01).
   */
  async close(
    ctx: AccessContext,
    user: RequestUser,
    dto: { organizationId: string; month: string },
    client: ClientInfo,
  ) {
    if (!ctx.canAccess(PERMISSIONS.FINANCE_PERIOD_CLOSE, { organizationId: dto.organizationId }))
      throw AppException.forbidden('Закрытие месяца доступно на уровне организации');
    const month = monthStart(dto.month.length === 7 ? `${dto.month}-01` : dto.month);
    if (month >= currentMonth())
      throw AppException.badRequest('Закрыть можно только завершившийся месяц');
    const prev = await this.prisma.financePeriod.findUnique({
      where: { organizationId_month: { organizationId: dto.organizationId, month: asDate(month) } },
    });
    if (prev?.status === 'CLOSED') throw AppException.conflict('Месяц уже закрыт');
    const result = await this.run(null, {
      organizationId: dto.organizationId,
      from: month,
      to: monthEnd(month),
    });
    if (!result.balanced)
      throw AppException.conflict(
        `Сверка не сошлась (${result.issues.length} расхождений): закрытие невозможно до разбора исходных операций`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.financePeriod.upsert({
        where: {
          organizationId_month: { organizationId: dto.organizationId, month: asDate(month) },
        },
        create: {
          organizationId: dto.organizationId,
          month: asDate(month),
          status: 'CLOSED',
          closedAt: new Date(),
          closedById: user.id,
          closeReport: result as unknown as Prisma.InputJsonValue,
        },
        update: {
          status: 'CLOSED',
          closedAt: new Date(),
          closedById: user.id,
          closeReport: result as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          actorUserId: user.id,
          action: 'finance.period_closed',
          entityType: 'Organization',
          entityId: dto.organizationId,
          organizationId: dto.organizationId,
          data: { month: ym(month), flows: result.flows, closing: result.closing },
          client,
        },
        tx,
      );
    });
    return { month: ym(month), status: 'CLOSED' as const, reconciliation: result };
  }

  static defaultRange(): { from: string; to: string } {
    return { from: currentMonth(), to: today() };
  }
}
