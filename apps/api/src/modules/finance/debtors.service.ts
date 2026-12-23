import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  type DebtorDynamicsPoint,
  type DebtorListResponse,
  type DebtorQuery,
  type DebtorRow,
  type DebtorSummary,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { fullName } from '../children-parents/shared/normalize.js';
import { SystemTasksService } from '../tasks/system-tasks.service.js';
import {
  daysInclusive,
  debtStreak,
  debtorBadge,
  monthEnd,
  nextMonth,
  prevMonth,
} from './domain/billing.js';
import { D, money } from './domain/money.js';
import {
  FinanceCore,
  asDate,
  childView,
  currentMonth,
  dateOnly,
  endOfDayInstant,
  today,
} from './finance-core.js';

interface DebtRow {
  id: string;
  debt: Prisma.Decimal;
  oldest: Date | null;
  last_charge: Date | null;
  total: bigint;
  t_debt: Prisma.Decimal;
}

/**
 * Должники (ТЗ 2.2.13–2.2.14) из реальных начислений и оплат. Контакты, комментарии и обещанная
 * дата — существующий механизм «Работа с семьёй» (`child_contacts`), второго журнала звонков нет.
 * Срез на конец месяца хранится в `debt_snapshots`; график показывает состояние на конец месяца.
 */
@Injectable()
export class DebtorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly systemTasks: SystemTasksService,
  ) {}

  async list(ctx: AccessContext, q: DebtorQuery): Promise<DebtorListResponse> {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope) throw AppException.forbidden();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 50));
    // Условия только по ребёнку — они же сужают журнал `fin` (показатели детей не зависят друг от друга).
    const childWhere: Prisma.Sql[] = [scope, this.core.searchClause(q.search, 'ch')];
    // Фильтр по статусу почти не сужает выборку (большинство детей активны) — в журнал не передаётся.
    const ledgerParts: Prisma.Sql[] = [...childWhere];
    if (!q.includeExpelled) childWhere.push(Prisma.sql`ch.status NOT IN ('EXPELLED', 'ARCHIVED')`);
    const selective: Prisma.Sql[] = [];
    if (q.branchId)
      selective.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`,
      );
    if (q.coachId)
      selective.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_services s WHERE s.child_id = ch.id AND s.status = 'ACTIVE' AND s.coach_id = ${q.coachId}::uuid)`,
      );
    if (q.responsibleId)
      selective.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_responsible_admins r WHERE r.child_id = ch.id AND r.valid_to IS NULL AND r.user_id = ${q.responsibleId}::uuid)`,
      );
    childWhere.push(...selective);
    ledgerParts.push(...selective);
    const where: Prisma.Sql[] = [...childWhere, Prisma.sql`f.debt > 0`];
    if (q.period)
      where.push(Prisma.sql`EXISTS (SELECT 1 FROM fin_charges fc WHERE fc.child_id = ch.id AND fc.net > fc.paid
        AND fc.period = ${`${q.period.slice(0, 7)}-01`}::date)`);
    if (q.minDebt) where.push(Prisma.sql`f.debt >= ${D(q.minDebt)}`);
    if (q.minDays) where.push(Prisma.sql`f.oldest <= ${asDate(today())}::date - ${q.minDays}::int`);
    const rows = await this.prisma.$queryRaw<DebtRow[]>`
      WITH ${this.core.ledgerSql(null, this.core.childLedgerFilter(ledgerParts))}
      SELECT ch.id, f.debt, f.oldest, f.last_charge, COUNT(*) OVER () AS total, SUM(f.debt) OVER () AS t_debt
      FROM fin f JOIN children ch ON ch.id = f.child_id
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY f.oldest ASC NULLS LAST, f.debt DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const items = await this.hydrate(rows);
    return {
      items,
      total: rows[0] ? Number(rows[0].total) : 0,
      page,
      pageSize,
      totalDebt: money(rows[0]?.t_debt ?? 0),
    };
  }

  /**
   * Метрики на срез (ТЗ 2.2.14): «Всего должников на срез», «Новые за месяц», «Хронические» и
   * динамика по месяцам — по сохранённым срезам на конец месяца, текущий месяц — на сегодня.
   */
  async summary(
    ctx: AccessContext,
    q: { branchId?: string; months?: number },
  ): Promise<DebtorSummary> {
    const scope = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!scope) throw AppException.forbidden();
    const branch = q.branchId
      ? Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`
      : Prisma.sql`TRUE`;
    const month = currentMonth();
    const horizon = Math.min(24, Math.max(3, q.months ?? 12));
    let from = month;
    for (let i = 1; i < horizon; i++) from = prevMonth(from);
    const snaps = await this.prisma.$queryRaw<
      { child_id: string; month: Date; debt: Prisma.Decimal }[]
    >`
      SELECT s.child_id, s.month, s.debt FROM debt_snapshots s JOIN children ch ON ch.id = s.child_id
      WHERE s.month >= ${asDate(prevMonth(from))} AND s.debt > 0 AND ${scope} AND ${branch}`;
    const live = await this.prisma.$queryRaw<{ id: string; debt: Prisma.Decimal }[]>`
      WITH ${this.core.ledgerSql(null, this.core.childLedgerFilter([scope, branch]))}
      SELECT ch.id, f.debt FROM fin f JOIN children ch ON ch.id = f.child_id
      WHERE f.debt > 0 AND ${scope} AND ${branch}`;
    const byMonth = new Map<string, Map<string, Prisma.Decimal>>();
    for (const s of snaps) {
      const m = dateOnly(s.month);
      const set = byMonth.get(m) ?? new Map<string, Prisma.Decimal>();
      set.set(s.child_id, s.debt);
      byMonth.set(m, set);
    }
    byMonth.set(month, new Map(live.map((l) => [l.id, l.debt])));
    const dynamics: DebtorDynamicsPoint[] = [];
    for (let m = from; m <= month; m = nextMonth(m)) {
      const cur = byMonth.get(m);
      if (!cur) continue; // среза нет (до запуска модуля) — точка не выдумывается
      const prev = byMonth.get(prevMonth(m)) ?? new Map();
      let chronic = 0;
      for (const id of cur.keys()) if (prev.has(id)) chronic++;
      dynamics.push({
        month: m.slice(0, 7),
        total: cur.size,
        newCount: cur.size - chronic,
        chronic,
        amount: money([...cur.values()].reduce((a, x) => a.add(x), D(0))),
        source: m === month ? 'LIVE' : 'SNAPSHOT',
      });
    }
    const last = dynamics.at(-1) ?? { total: 0, newCount: 0, chronic: 0, amount: '0.00' };
    return {
      month: month.slice(0, 7),
      total: last.total,
      newCount: last.newCount,
      chronic: last.chronic,
      amount: last.amount,
      dynamics,
    };
  }

  /**
   * Срезы задолженности на конец каждого завершённого месяца после запуска автоначисления
   * (идемпотентно: PK ребёнок × месяц). Значения — из журнала на момент конца месяца.
   */
  async runSnapshots(now = new Date()) {
    const month = currentMonth(now);
    const settings = await this.prisma.organizationFinanceSettings.findMany({
      where: { accrualStartMonth: { not: null } },
    });
    let created = 0;
    for (const s of settings) {
      for (let m = dateOnly(s.accrualStartMonth as Date); m < month; m = nextMonth(m)) {
        const exists = await this.prisma.debtSnapshot.findFirst({
          where: { organizationId: s.organizationId, month: asDate(m) },
          select: { childId: true },
        });
        const marker = await this.prisma.auditLog.findFirst({
          where: {
            action: 'finance.debt_snapshot',
            entityId: s.organizationId,
            diff: { path: ['month'], equals: m },
          },
          select: { id: true },
        });
        if (exists || marker) continue;
        const asOf = endOfDayInstant(monthEnd(m));
        const rows = await this.prisma.$queryRaw<
          { child_id: string; debt: Prisma.Decimal; oldest: Date | null }[]
        >`
          WITH ${this.core.ledgerSql(asOf)}
          SELECT f.child_id, f.debt, f.oldest FROM fin f JOIN children ch ON ch.id = f.child_id
          WHERE ch.organization_id = ${s.organizationId}::uuid AND f.debt > 0`;
        await this.prisma.$transaction(async (tx) => {
          if (rows.length)
            await tx.debtSnapshot.createMany({
              data: rows.map((r) => ({
                childId: r.child_id,
                month: asDate(m),
                organizationId: s.organizationId,
                debt: r.debt,
                oldestChargeDate: r.oldest,
              })),
              skipDuplicates: true,
            });
          // Отметка «срез сформирован» — и для месяца без должников (пустой срез тоже факт).
          await tx.auditLog.create({
            data: {
              actorUserId: null,
              action: 'finance.debt_snapshot',
              entityType: 'Organization',
              entityId: s.organizationId,
              organizationId: s.organizationId,
              diff: { month: m, debtors: rows.length },
            },
          });
        });
        created += rows.length;
      }
    }
    return { created };
  }

  /**
   * Обещанная дата оплаты (ТЗ 2.2.13): на дату — задача ответственному (если долг не погашен);
   * после погашения задача закрывается автоматически, частичный долг остаётся видимым.
   */
  async runPromises() {
    const now = today();
    const contacts = await this.prisma.childContact.findMany({
      where: { promisedPaymentOn: { lte: asDate(now) } },
      select: {
        id: true,
        childId: true,
        branchId: true,
        adminUserId: true,
        promisedPaymentOn: true,
        child: {
          select: {
            organizationId: true,
            lastName: true,
            firstName: true,
            middleName: true,
            branches: { select: { branchId: true }, take: 1 },
          },
        },
      },
      orderBy: { contactedAt: 'desc' },
    });
    const latest = new Map<string, (typeof contacts)[number]>();
    for (const c of contacts) if (!latest.has(c.childId)) latest.set(c.childId, c);
    let created = 0;
    for (const c of latest.values()) {
      const t = await this.core.accountTotals(this.prisma, c.childId);
      if (t.debt.lte(0)) continue;
      const branchId = c.branchId ?? c.child.branches[0]?.branchId;
      if (!branchId) continue;
      const responsible = await this.prisma.childResponsibleAdmin.findFirst({
        where: {
          childId: c.childId,
          validTo: null,
          ...(c.branchId ? { branchId: c.branchId } : {}),
        },
        select: { userId: true },
      });
      const r = await this.systemTasks.ensure({
        sourceKey: `promise:${c.id}`,
        organizationId: c.child.organizationId,
        branchId,
        kind: 'PAYMENT_PROMISE',
        title: `Обещанная дата оплаты: ${fullName(c.child)}`,
        basis: `Родитель обещал оплатить до ${dateOnly(c.promisedPaymentOn as Date)}; долг ${money(t.debt)} ₸`,
        assigneeId: responsible?.userId ?? c.adminUserId,
        dueAt: endOfDayInstant(now),
        childId: c.childId,
      });
      if (r.created) created++;
    }
    // Автозакрытие: долг погашен полностью.
    const open = await this.prisma.task.findMany({
      where: {
        kind: 'PAYMENT_PROMISE',
        status: { in: ['SUBMITTED', 'IN_PROGRESS', 'NEEDS_INFO'] },
      },
      select: { sourceKey: true, childId: true },
    });
    let closed = 0;
    for (const task of open) {
      if (!task.childId || !task.sourceKey) continue;
      const t = await this.core.accountTotals(this.prisma, task.childId);
      if (
        t.debt.lte(0) &&
        (await this.systemTasks.close(task.sourceKey, 'Задолженность погашена', null))
      )
        closed++;
    }
    return { created, closed };
  }

  /** Источник «Зоны риска» (ТЗ 2.4.2): неоплаченные начисления на 16-е число (порог — настройка). */
  async unpaidRisk(childId: string, unpaidDay: number) {
    const now = today();
    const day = Number(now.slice(8, 10));
    const states = await this.core.chargeStates(this.prisma, { childId });
    const month = currentMonth();
    const overdue = states.filter(
      (s) => s.remaining.gt(0) && (s.period < month || (s.period === month && day >= unpaidDay)),
    );
    if (!overdue.length) return null;
    const sum = overdue.reduce((a, s) => a.add(s.remaining), D(0));
    return {
      reason: 'UNPAID_CHARGES' as const,
      detail: `${money(sum)} ₸ · ${overdue.map((s) => s.number).join(', ')}`,
    };
  }

  async promiseRisk(childId: string) {
    const contact = await this.prisma.childContact.findFirst({
      where: { childId, promisedPaymentOn: { not: null } },
      orderBy: { contactedAt: 'desc' },
      select: { promisedPaymentOn: true },
    });
    if (!contact?.promisedPaymentOn || dateOnly(contact.promisedPaymentOn) >= today()) return null;
    const t = await this.core.accountTotals(this.prisma, childId);
    if (t.debt.lte(0)) return null;
    return {
      reason: 'OVERDUE_PROMISED_PAYMENT' as const,
      detail: `Обещано до ${dateOnly(contact.promisedPaymentOn)}; долг ${money(t.debt)} ₸`,
    };
  }

  private async hydrate(rows: DebtRow[]): Promise<DebtorRow[]> {
    const ids = rows.map((r) => r.id);
    if (!ids.length) return [];
    const month = currentMonth();
    const [children, snaps, contacts] = await Promise.all([
      this.prisma.child.findMany({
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
          parents: {
            select: {
              isPrimaryContact: true,
              parent: {
                select: {
                  id: true,
                  lastName: true,
                  firstName: true,
                  middleName: true,
                  phone: true,
                  whatsappPhone: true,
                },
              },
            },
          },
          services: {
            where: { status: 'ACTIVE' },
            select: { group: { select: { id: true, name: true } } },
          },
          responsibleAdmins: {
            where: { validTo: null },
            select: { user: { select: { id: true, fullName: true } } },
            take: 1,
          },
        },
      }),
      this.prisma.debtSnapshot.findMany({
        where: { childId: { in: ids }, debt: { gt: 0 } },
        select: { childId: true, month: true },
      }),
      this.prisma.childContact.findMany({
        where: { childId: { in: ids } },
        orderBy: { contactedAt: 'desc' },
        select: {
          childId: true,
          contactedAt: true,
          result: true,
          type: true,
          promisedPaymentOn: true,
        },
      }),
    ]);
    const cm = new Map(children.map((c) => [c.id, c]));
    const now = today();
    return rows.map((r) => {
      const c = cm.get(r.id)!;
      const months = new Set(snaps.filter((s) => s.childId === r.id).map((s) => dateOnly(s.month)));
      months.add(month);
      const streak = debtStreak(month, months);
      const primary = c.parents.find((p) => p.isPrimaryContact) ?? c.parents[0];
      const myContacts = contacts.filter((x) => x.childId === r.id);
      const promise = myContacts.find((x) => x.promisedPaymentOn);
      const oldest = r.oldest ? dateOnly(r.oldest) : now;
      return {
        child: { ...childView(c), status: c.status },
        parent: primary
          ? {
              id: primary.parent.id,
              fullName: fullName(primary.parent),
              phone: primary.parent.phone,
              whatsappPhone: primary.parent.whatsappPhone,
            }
          : null,
        branch: c.branches[0]?.branch ?? null,
        groups: c.services.flatMap((s) => (s.group ? [s.group] : [])),
        debt: money(r.debt),
        daysOverdue: oldest < now ? daysInclusive(oldest, now) - 1 : 0,
        oldestChargeDate: oldest,
        lastChargeDate: r.last_charge ? dateOnly(r.last_charge) : oldest,
        responsible: c.responsibleAdmins[0]?.user ?? null,
        lastContact: myContacts[0]
          ? {
              at: myContacts[0].contactedAt.toISOString(),
              result: myContacts[0].result,
              type: myContacts[0].type,
            }
          : null,
        promisedPaymentOn: promise?.promisedPaymentOn ? dateOnly(promise.promisedPaymentOn) : null,
        promiseOverdue: Boolean(
          promise?.promisedPaymentOn && dateOnly(promise.promisedPaymentOn) < now,
        ),
        badge: debtorBadge(streak),
      };
    });
  }
}
