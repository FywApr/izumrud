import { Injectable } from '@nestjs/common';
import {
  PRIMARY_CATEGORIES,
  type ChargeStatus,
  type PermissionCode,
  type TariffCategory,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { fullName, normalizeSearch } from '../children-parents/shared/normalize.js';
import { monthStart } from './domain/billing.js';
import { D, Decimal, ZERO, maxD, money } from './domain/money.js';

export type Db = Prisma.TransactionClient | PrismaService;

export const FINANCE_TZ = 'Asia/Almaty';

/** Сегодня (YYYY-MM-DD) в зоне сети. */
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: FINANCE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
/** Сегодня (YYYY-MM-DD) в заданной зоне (зона филиала). */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
export const currentMonth = (now = new Date()) => monthStart(today(now));
export const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
export const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const ym = (d: Date | string) => (typeof d === 'string' ? d : dateOnly(d)).slice(0, 7);
/** Конец календарного дня в зоне сети (UTC-момент) — граница «на дату» для журнала. */
export function endOfDayInstant(date: string): Date {
  // Asia/Almaty — UTC+5 без перехода на летнее время (Q-D1).
  return new Date(new Date(`${date}T23:59:59.999+05:00`).getTime());
}

export const person = { select: { id: true, fullName: true } } as const;
export const childBrief = {
  select: { id: true, lastName: true, firstName: true, middleName: true, code: true, status: true },
} as const;
export function childView(c: {
  id: string;
  lastName: string;
  firstName: string;
  middleName: string | null;
  code: string;
}) {
  return { id: c.id, fullName: fullName(c), code: c.code };
}

/** Состояние начисления, вычисленное из журнала (без хранимых статусов). */
export interface ChargeState {
  id: string;
  number: string;
  childId: string;
  organizationId: string;
  branchId: string;
  serviceId: string | null;
  category: TariffCategory;
  period: string;
  accrualDate: string;
  amount: Decimal;
  adjustments: Decimal;
  adjustmentsCount: number;
  net: Decimal;
  paid: Decimal;
  remaining: Decimal;
  status: ChargeStatus;
  primary: boolean;
}

export function chargeStatus(net: Decimal, paid: Decimal, hasAdjustments: boolean): ChargeStatus {
  const remaining = maxD(net.sub(paid), ZERO);
  if (remaining.lte(0)) return hasAdjustments ? 'RECALCULATED' : 'PAID';
  return paid.gt(0) ? 'PARTIAL' : 'UNPAID';
}

export interface AccountTotals {
  charged: Decimal;
  adjusted: Decimal;
  paid: Decimal;
  refunded: Decimal;
  accountAdjusted: Decimal;
  allocated: Decimal;
  balance: Decimal;
  reserved: Decimal;
  available: Decimal;
  debt: Decimal;
  operations: number;
}

/**
 * Ядро журнала: блокировка ребёнка, вычисление состояний начислений и лицевого счёта, область
 * доступа, расчётные периоды. Все денежные операции ребёнка выполняются под блокировкой строки
 * `children` (ADR-023) — параллельные сотрудники сериализуются, проверки сумм выполняются внутри.
 */
@Injectable()
export class FinanceCore {
  constructor(private readonly prisma: PrismaService) {}

  async lockChild(tx: Prisma.TransactionClient, childId: string) {
    const rows = await tx.$queryRaw<{ id: string; organization_id: string }[]>`
      SELECT id, organization_id FROM children WHERE id = ${childId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppException.notFound('Ребёнок не найден');
    return { id: rows[0]!.id, organizationId: rows[0]!.organization_id };
  }

  // -------------------------------------------------------------------------
  // Область доступа
  // -------------------------------------------------------------------------
  /** Ребёнок в области права; иначе 404 (объект вне области не раскрывается). */
  async childInScope(
    ctx: AccessContext,
    permission: PermissionCode,
    childId: string,
    db: Db = this.prisma,
  ) {
    const child = await db.child.findUnique({
      where: { id: childId },
      select: {
        id: true,
        organizationId: true,
        lastName: true,
        firstName: true,
        middleName: true,
        code: true,
        status: true,
        branches: { select: { branchId: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!child) throw AppException.notFound('Ребёнок не найден');
    if (!ctx.has(permission)) throw AppException.forbidden();
    const branchIds = child.branches.map((b) => b.branchId);
    if (!ctx.canAccessAny(permission, child.organizationId, branchIds))
      throw AppException.notFound('Ребёнок не найден');
    return { ...child, branchIds };
  }

  /** Нет права вообще — 403; право есть, но объект вне области — 404 (существование не раскрывается). */
  assertResource(
    ctx: AccessContext,
    permission: PermissionCode,
    r: { organizationId: string; branchId: string | null },
  ) {
    if (!ctx.has(permission)) throw AppException.forbidden();
    const ok = r.branchId
      ? ctx.canAccess(permission, { organizationId: r.organizationId, branchId: r.branchId })
      : ctx.canAccess(permission, { organizationId: r.organizationId });
    if (!ok) throw AppException.notFound('Запись не найдена');
  }

  /** SQL-условие области для таблицы с `organization_id` и `branch_id`. null — нет доступа. */
  scopeSql(ctx: AccessContext, permission: PermissionCode, alias: string): Prisma.Sql | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return Prisma.sql`TRUE`;
    const a = Prisma.raw(alias);
    const parts: Prisma.Sql[] = [];
    if (scope.organizationIds.length)
      parts.push(
        Prisma.sql`${a}.organization_id IN (${Prisma.join(scope.organizationIds.map((id) => Prisma.sql`${id}::uuid`))})`,
      );
    if (scope.branchIds.length)
      parts.push(
        Prisma.sql`${a}.branch_id IN (${Prisma.join(scope.branchIds.map((id) => Prisma.sql`${id}::uuid`))})`,
      );
    return parts.length ? Prisma.sql`(${Prisma.join(parts, ' OR ')})` : Prisma.sql`FALSE`;
  }

  /** SQL-условие области ребёнка: организация или прикрепление к доступному филиалу. */
  childScopeSql(
    ctx: AccessContext,
    permission: PermissionCode,
    childAlias: string,
  ): Prisma.Sql | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return Prisma.sql`TRUE`;
    const c = Prisma.raw(childAlias);
    const parts: Prisma.Sql[] = [];
    if (scope.organizationIds.length)
      parts.push(
        Prisma.sql`${c}.organization_id IN (${Prisma.join(scope.organizationIds.map((id) => Prisma.sql`${id}::uuid`))})`,
      );
    if (scope.branchIds.length)
      parts.push(
        Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ${c}.id AND cb.branch_id IN (${Prisma.join(
          scope.branchIds.map((id) => Prisma.sql`${id}::uuid`),
        )}))`,
      );
    return parts.length ? Prisma.sql`(${Prisma.join(parts, ' OR ')})` : Prisma.sql`FALSE`;
  }

  /** Prisma-фильтр филиала по праву. */
  branchWhere(ctx: AccessContext, permission: PermissionCode): Prisma.BranchWhereInput | null {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return null;
    if (scope.kind === 'all') return { status: { in: ['ACTIVE', 'ARCHIVED'] } };
    return {
      OR: [{ organizationId: { in: scope.organizationIds } }, { id: { in: scope.branchIds } }],
    };
  }

  /** Организации, к которым у пользователя есть право (для справочников уровня организации). */
  async organizationsFor(ctx: AccessContext, permission: PermissionCode): Promise<string[]> {
    const scope = ctx.scopeFilter(permission);
    if (scope.kind === 'none') return [];
    if (scope.kind === 'all')
      return (await this.prisma.organization.findMany({ select: { id: true } })).map((o) => o.id);
    const viaBranches = scope.branchIds.length
      ? await this.prisma.branch.findMany({
          where: { id: { in: scope.branchIds } },
          select: { organizationId: true },
        })
      : [];
    return [...new Set([...scope.organizationIds, ...viaBranches.map((b) => b.organizationId)])];
  }

  // -------------------------------------------------------------------------
  // Расчётные периоды (ТЗ 2.2.4)
  // -------------------------------------------------------------------------
  async isClosed(organizationId: string, date: string, db: Db = this.prisma) {
    const row = await db.financePeriod.findUnique({
      where: { organizationId_month: { organizationId, month: asDate(monthStart(date)) } },
      select: { status: true },
    });
    return row?.status === 'CLOSED';
  }

  async assertOpen(organizationId: string, date: string, db: Db = this.prisma) {
    if (await this.isClosed(organizationId, date, db))
      throw AppException.conflict(
        `Расчётный месяц ${ym(date)} закрыт: операции этого месяца не изменяются — оформите корректировку в текущем периоде`,
      );
  }

  // -------------------------------------------------------------------------
  // Состояние начислений и лицевого счёта
  // -------------------------------------------------------------------------
  async chargeStates(db: Db, where: Prisma.ChargeWhereInput): Promise<ChargeState[]> {
    const rows = await db.charge.findMany({
      where,
      select: {
        id: true,
        number: true,
        childId: true,
        organizationId: true,
        branchId: true,
        serviceId: true,
        category: true,
        period: true,
        accrualDate: true,
        amount: true,
        adjustments: { select: { amount: true } },
        allocations: { where: { revokedAt: null }, select: { amount: true } },
      },
      orderBy: [{ period: 'asc' }, { accrualDate: 'asc' }, { number: 'asc' }],
    });
    return rows.map((r) => {
      const adjustments = r.adjustments.reduce((a, x) => a.add(x.amount), ZERO);
      const paid = r.allocations.reduce((a, x) => a.add(x.amount), ZERO);
      const net = r.amount.add(adjustments);
      return {
        id: r.id,
        number: r.number,
        childId: r.childId,
        organizationId: r.organizationId,
        branchId: r.branchId,
        serviceId: r.serviceId,
        category: r.category,
        period: dateOnly(r.period),
        accrualDate: dateOnly(r.accrualDate),
        amount: r.amount,
        adjustments,
        adjustmentsCount: r.adjustments.length,
        net,
        paid,
        remaining: maxD(net.sub(paid), ZERO),
        status: chargeStatus(net, paid, r.adjustments.length > 0),
        primary: PRIMARY_CATEGORIES.includes(r.category),
      };
    });
  }

  /** Лицевой счёт ребёнка из журнала: остаток = оплаты − распределения − возвраты + корректировки. */
  async accountTotals(db: Db, childId: string): Promise<AccountTotals> {
    const [pay, alloc, refundsDone, refundsPending, accAdj, charges] = await Promise.all([
      db.payment.aggregate({ where: { childId }, _sum: { amount: true }, _count: true }),
      db.paymentAllocation.aggregate({
        where: { childId, revokedAt: null },
        _sum: { amount: true },
        _count: true,
      }),
      db.refund.aggregate({
        where: { childId, status: 'DONE' },
        _sum: { amount: true },
        _count: true,
      }),
      db.refund.aggregate({
        where: { childId, status: 'PENDING' },
        _sum: { amount: true },
        _count: true,
      }),
      db.accountAdjustment.aggregate({ where: { childId }, _sum: { amount: true }, _count: true }),
      this.chargeStates(db, { childId }),
    ]);
    const paid = D(pay._sum.amount);
    const allocated = D(alloc._sum.amount);
    const refunded = D(refundsDone._sum.amount);
    const reserved = D(refundsPending._sum.amount);
    const accountAdjusted = D(accAdj._sum.amount);
    const balance = paid.sub(allocated).sub(refunded).add(accountAdjusted);
    const charged = charges.reduce((a, c) => a.add(c.amount), ZERO);
    const adjusted = charges.reduce((a, c) => a.add(c.adjustments), ZERO);
    const debt = charges.reduce((a, c) => a.add(c.remaining), ZERO);
    const adjCount = charges.reduce((a, c) => a + c.adjustmentsCount, 0);
    return {
      charged,
      adjusted,
      paid,
      refunded,
      accountAdjusted,
      allocated,
      balance,
      reserved,
      available: maxD(balance.sub(reserved), ZERO),
      debt,
      operations:
        charges.length +
        adjCount +
        pay._count +
        alloc._count +
        refundsDone._count +
        refundsPending._count +
        accAdj._count,
    };
  }

  /** Версия счёта ребёнка для защиты от одновременных изменений (число операций и время). */
  async accountVersion(db: Db, childId: string): Promise<string> {
    const rows = await db.$queryRaw<{ v: string }[]>`
      SELECT concat_ws(':',
        (SELECT count(*) FROM charges WHERE child_id = ${childId}::uuid),
        (SELECT count(*) FROM charge_adjustments WHERE child_id = ${childId}::uuid),
        (SELECT count(*) FROM payments WHERE child_id = ${childId}::uuid),
        (SELECT count(*) FROM payment_allocations WHERE child_id = ${childId}::uuid),
        (SELECT count(*) FROM payment_allocations WHERE child_id = ${childId}::uuid AND revoked_at IS NOT NULL),
        (SELECT count(*) FROM refunds WHERE child_id = ${childId}::uuid),
        (SELECT count(*) FROM refunds WHERE child_id = ${childId}::uuid AND status <> 'PENDING'),
        (SELECT count(*) FROM account_adjustments WHERE child_id = ${childId}::uuid)
      ) AS v`;
    return rows[0]?.v ?? '0';
  }

  /** Имена пользователей по идентификаторам (для журналов). */
  async users(ids: readonly (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!unique.length) return new Map<string, { id: string; fullName: string }>();
    const rows = await this.prisma.user.findMany({ where: { id: { in: unique } }, ...person });
    return new Map(rows.map((r) => [r.id, r]));
  }

  /**
   * CTE `fin(child_id, charged, adjusted, debt, oldest, last_charge, paid, allocated, refunded,
   * reserved, acc)` — показатели лицевого счёта каждого ребёнка из журнала на момент `asOf`
   * (null — сейчас). Остаток = paid − allocated − refunded + acc. Используется списками, срезами
   * задолженности и сверкой: одна формула для API, UI и Excel.
   *
   * `childFilter` — необязательное условие на таблицу `children` с псевдонимом `ch` (область, филиал,
   * статус, поиск): журнал агрегируется только по подходящим детям. Показатели каждого ребёнка не
   * зависят от других детей, поэтому строки `fin` для подходящих детей те же, что без фильтра;
   * вызывающий обязан сам применять то же условие при соединении `fin` с `children`.
   */
  ledgerSql(asOf: Date | null, childFilter?: Prisma.Sql): Prisma.Sql {
    const at = (col: string) =>
      asOf ? Prisma.sql`${Prisma.raw(col)} <= ${asOf}` : Prisma.sql`TRUE`;
    const after = (col: string) =>
      asOf ? Prisma.sql`${Prisma.raw(col)} > ${asOf}` : Prisma.sql`FALSE`;
    const ofChildren = (col: string) =>
      childFilter
        ? Prisma.sql`${Prisma.raw(col)} IN (SELECT ch.id FROM children ch WHERE ${childFilter})`
        : Prisma.sql`TRUE`;
    return Prisma.sql`
      fin_charges AS (
        SELECT c.id, c.child_id, c.accrual_date, c.period, c.amount,
          c.amount + COALESCE(adj.total, 0) AS net,
          COALESCE(alloc.total, 0) AS paid
        FROM charges c
        LEFT JOIN (
          SELECT j.charge_id, SUM(j.amount) AS total FROM charge_adjustments j
          WHERE ${at('j.created_at')} AND ${ofChildren('j.child_id')} GROUP BY j.charge_id
        ) adj ON adj.charge_id = c.id
        LEFT JOIN (
          SELECT a.charge_id, SUM(a.amount) AS total FROM payment_allocations a
          WHERE ${at('a.created_at')} AND (a.revoked_at IS NULL OR ${after('a.revoked_at')})
            AND ${ofChildren('a.child_id')}
          GROUP BY a.charge_id
        ) alloc ON alloc.charge_id = c.id
        WHERE ${at('c.created_at')} AND ${ofChildren('c.child_id')}
      ),
      fin AS (
        SELECT child_id,
          SUM(charged) AS charged, SUM(adjusted) AS adjusted, SUM(debt) AS debt,
          MIN(oldest) AS oldest, MAX(last_charge) AS last_charge,
          SUM(paid) AS paid, SUM(allocated) AS allocated, SUM(refunded) AS refunded,
          SUM(reserved) AS reserved, SUM(acc) AS acc
        FROM (
          SELECT child_id, amount AS charged, net - amount AS adjusted, GREATEST(net - paid, 0) AS debt,
                 CASE WHEN net > paid THEN accrual_date END AS oldest, accrual_date AS last_charge,
                 0::numeric AS paid, 0::numeric AS allocated, 0::numeric AS refunded, 0::numeric AS reserved, 0::numeric AS acc
          FROM fin_charges
          UNION ALL
          SELECT child_id, 0, 0, 0, NULL::date, NULL::date, amount, 0, 0, 0, 0 FROM payments WHERE ${at('created_at')} AND ${ofChildren('child_id')}
          UNION ALL
          SELECT child_id, 0, 0, 0, NULL, NULL, 0, amount, 0, 0, 0 FROM payment_allocations
            WHERE ${at('created_at')} AND (revoked_at IS NULL OR ${after('revoked_at')})
              AND ${ofChildren('child_id')}
          UNION ALL
          SELECT child_id, 0, 0, 0, NULL, NULL, 0, 0, amount, 0, 0 FROM refunds
            WHERE child_id IS NOT NULL AND status = 'DONE' AND ${at('completed_at')}
              AND ${ofChildren('child_id')}
          UNION ALL
          SELECT child_id, 0, 0, 0, NULL, NULL, 0, 0, 0, amount, 0 FROM refunds
            WHERE child_id IS NOT NULL AND ${at('requested_at')}
              AND (completed_at IS NULL OR ${after('completed_at')})
              AND (cancelled_at IS NULL OR ${after('cancelled_at')})
              AND ${ofChildren('child_id')}
          UNION ALL
          SELECT child_id, 0, 0, 0, NULL, NULL, 0, 0, 0, 0, amount FROM account_adjustments WHERE ${at('created_at')} AND ${ofChildren('child_id')}
        ) u
        GROUP BY child_id
      )`;
  }

  /**
   * Условие `childFilter` для `ledgerSql`: отбрасывает тривиальные `TRUE` и возвращает undefined, если
   * ограничивать нечем (тогда журнал считается по всем детям, как раньше).
   */
  childLedgerFilter(parts: readonly Prisma.Sql[]): Prisma.Sql | undefined {
    const real = parts.filter(
      (p) => !(p.values.length === 0 && p.strings.join('').trim() === 'TRUE'),
    );
    return real.length ? Prisma.join(real, ' AND ') : undefined;
  }

  searchClause(search: string | undefined, childAlias = 'ch'): Prisma.Sql {
    const q = search?.trim();
    if (!q) return Prisma.sql`TRUE`;
    const a = Prisma.raw(childAlias);
    const norm = `%${normalizeSearch(q)}%`;
    return Prisma.sql`(${a}.search_name LIKE ${norm} OR upper(${a}.code) = ${q.toUpperCase()})`;
  }
}

export { money, D, ZERO };
