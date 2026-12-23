import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  FINANCE_REPORT_LABELS,
  PERMISSIONS,
  REFUND_BASIS_LABELS,
  REFUND_STATUS_LABELS,
  TARIFF_CATEGORY_LABELS,
  type FinanceReport,
  type FinanceReportKind,
  type FinanceReportQuery,
  type FinanceSummary,
  type TariffCategory,
} from '@izumrud/shared';
import { AppException } from '../../common/errors/app.exception.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { AccessContext } from '../access-control/access-context.js';
import { fullName } from '../children-parents/shared/normalize.js';
import { BankPaymentsService } from './bank/bank-payments.service.js';
import { D, ZERO, money } from './domain/money.js';
import { FinanceCore, currentMonth, dateOnly, endOfDayInstant, today, ym } from './finance-core.js';
import { ReconciliationService } from './reconciliation.service.js';

type Row = Record<string, string | number | null>;

/**
 * Отчёты (ТЗ 2.2.19) и сводка «Финансы и оплаты». Каждая сумма помечена категорией: начисления
 * (доход), поступления (деньги), задолженность, обязательства школы — доход и деньги не смешиваются.
 * Excel строится из того же расчёта, что и ответ API: значения совпадают до тиына.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly reconciliation: ReconciliationService,
    private readonly bank: BankPaymentsService,
  ) {}

  async summary(
    ctx: AccessContext,
    q: { from?: string; to?: string; branchId?: string },
  ): Promise<FinanceSummary> {
    const from = q.from ?? currentMonth();
    const to = q.to ?? today();
    const pay = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_READ, 'p');
    const kids = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_READ, 'ch');
    if (!pay || !kids) throw AppException.forbidden();
    const branchP = q.branchId ? Prisma.sql`p.branch_id = ${q.branchId}::uuid` : Prisma.sql`TRUE`;
    const branchC = q.branchId ? Prisma.sql`c.branch_id = ${q.branchId}::uuid` : Prisma.sql`TRUE`;
    const branchK = q.branchId
      ? Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`
      : Prisma.sql`TRUE`;
    const chargeScope = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_READ, 'c')!;
    const [payments] = await this.prisma.$queryRaw<{ s: Prisma.Decimal | null; n: bigint }[]>`
      SELECT SUM(p.amount) AS s, COUNT(*) AS n FROM payments p
      WHERE ${pay} AND ${branchP} AND p.paid_on BETWEEN ${from}::date AND ${to}::date`;
    const [charges] = await this.prisma.$queryRaw<
      { s: Prisma.Decimal | null; adj: Prisma.Decimal | null; n: bigint }[]
    >`
      SELECT SUM(c.amount) AS s, SUM(COALESCE(adj.s, 0)) AS adj,
             COUNT(*) AS n
      FROM charges c
      LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM charge_adjustments GROUP BY charge_id) adj ON adj.charge_id = c.id
      WHERE ${chargeScope} AND ${branchC}
        AND c.period BETWEEN date_trunc('month', ${from}::date)::date AND ${to}::date`;
    const [ledger] = await this.prisma.$queryRaw<
      {
        debt: Prisma.Decimal | null;
        debtors: bigint;
        balance: Prisma.Decimal | null;
        reserved: Prisma.Decimal | null;
        holders: bigint;
      }[]
    >`
      WITH ${this.core.ledgerSql(null)}
      SELECT SUM(f.debt) AS debt, COUNT(*) FILTER (WHERE f.debt > 0) AS debtors,
             SUM(f.paid - f.allocated - f.refunded + f.acc) AS balance, SUM(f.reserved) AS reserved,
             COUNT(*) FILTER (WHERE f.paid - f.allocated - f.refunded + f.acc > 0) AS holders
      FROM fin f JOIN children ch ON ch.id = f.child_id WHERE ${kids} AND ${branchK}`;
    // C7: счётчики по области пользователя (организации + филиалы), а не по всей организации.
    // Банковские операции не имеют филиала — их видят только пользователи с областью организации/сети.
    const sf = ctx.scopeFilter(PERMISSIONS.FINANCE_READ);
    const scopedWhere =
      sf.kind === 'all'
        ? {}
        : {
            OR: [
              ...(sf.kind === 'scoped' && sf.organizationIds.length
                ? [{ organizationId: { in: sf.organizationIds } }]
                : []),
              ...(sf.kind === 'scoped' && sf.branchIds.length
                ? [{ branchId: { in: sf.branchIds } }]
                : []),
            ],
          };
    const orgLevel =
      sf.kind === 'all'
        ? {}
        : { organizationId: { in: sf.kind === 'scoped' ? sf.organizationIds : [] } };
    const [unmatched, pendingRefunds, pendingRecalcs] = await Promise.all([
      this.prisma.bankOperation.count({ where: { ...orgLevel, status: 'UNMATCHED' } }),
      this.prisma.refund.count({ where: { ...scopedWhere, status: 'PENDING' } }),
      this.prisma.recalculationRequest.count({ where: { ...scopedWhere, status: 'PENDING' } }),
    ]);
    return {
      from,
      to,
      payments: {
        amount: money(payments?.s ?? 0),
        count: Number(payments?.n ?? 0),
        nature: 'CASH',
      },
      charges: {
        amount: money(charges?.s ?? 0),
        net: money(D(charges?.s ?? 0).add(D(charges?.adj ?? 0))),
        count: Number(charges?.n ?? 0),
        nature: 'ACCRUAL',
      },
      debt: {
        amount: money(ledger?.debt ?? 0),
        debtors: Number(ledger?.debtors ?? 0),
        nature: 'DEBT',
      },
      accounts: {
        balance: money(ledger?.balance ?? 0),
        reserved: money(ledger?.reserved ?? 0),
        children: Number(ledger?.holders ?? 0),
        nature: 'LIABILITY',
      },
      unmatched,
      pendingRefunds,
      pendingRecalcs,
      bank: this.bank.status(),
    };
  }

  async report(
    ctx: AccessContext,
    kind: FinanceReportKind,
    q: FinanceReportQuery,
  ): Promise<FinanceReport> {
    const from = q.from ?? currentMonth();
    const to = q.to ?? today();
    const pay = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_REPORTS_READ, 'p');
    const chg = this.core.scopeSql(ctx, PERMISSIONS.FINANCE_REPORTS_READ, 'c');
    const kids = this.core.childScopeSql(ctx, PERMISSIONS.FINANCE_REPORTS_READ, 'ch');
    if (!pay || !chg || !kids) throw AppException.forbidden();
    const org = (alias: string) =>
      q.organizationId
        ? Prisma.sql`${Prisma.raw(alias)}.organization_id = ${q.organizationId}::uuid`
        : Prisma.sql`TRUE`;
    const branch = (alias: string) =>
      q.branchId
        ? Prisma.sql`${Prisma.raw(alias)}.branch_id = ${q.branchId}::uuid`
        : Prisma.sql`TRUE`;
    const chargeFilter = [
      chg,
      org('c'),
      branch('c'),
      q.category ? Prisma.sql`c.category = ${q.category}::tariff_category` : Prisma.sql`TRUE`,
      q.directionId ? Prisma.sql`t.direction_id = ${q.directionId}::uuid` : Prisma.sql`TRUE`,
    ];
    const paymentFilter = [
      pay,
      org('p'),
      branch('p'),
      Prisma.sql`p.paid_on BETWEEN ${from}::date AND ${to}::date`,
      q.methodId ? Prisma.sql`p.method_id = ${q.methodId}::uuid` : Prisma.sql`TRUE`,
      q.authorId ? Prisma.sql`p.created_by_id = ${q.authorId}::uuid` : Prisma.sql`TRUE`,
      q.category || q.directionId
        ? Prisma.sql`EXISTS (SELECT 1 FROM payment_allocations a JOIN charges c ON c.id = a.charge_id JOIN tariffs t ON t.id = c.tariff_id
            WHERE a.payment_id = p.id AND a.revoked_at IS NULL
              AND ${q.category ? Prisma.sql`c.category = ${q.category}::tariff_category` : Prisma.sql`TRUE`}
              AND ${q.directionId ? Prisma.sql`t.direction_id = ${q.directionId}::uuid` : Prisma.sql`TRUE`})`
        : Prisma.sql`TRUE`,
    ];
    const base = {
      kind,
      title: FINANCE_REPORT_LABELS[kind],
      generatedAt: new Date().toISOString(),
    };

    switch (kind) {
      case 'payment-methods': {
        // Справочник способов — уровня организации: только организации области пользователя (C1).
        const reportOrgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_REPORTS_READ);
        const methodOrgFilter = reportOrgs.length
          ? Prisma.sql`m.organization_id IN (${Prisma.join(reportOrgs.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.sql`FALSE`;
        // Все способы из справочника, включая новые и архивные: отчёт подхватывает справочник сам.
        const rows = await this.prisma.$queryRaw<
          {
            name: string;
            channel: string | null;
            status: string;
            n: bigint;
            s: Prisma.Decimal | null;
          }[]
        >`
          SELECT m.name, m.channel, m.status::text AS status, COUNT(p.id) AS n, SUM(p.amount) AS s
          FROM payment_methods m
          LEFT JOIN payments p ON p.method_id = m.id AND ${Prisma.join(paymentFilter, ' AND ')}
          WHERE ${methodOrgFilter}
            AND ${q.organizationId ? Prisma.sql`m.organization_id = ${q.organizationId}::uuid` : Prisma.sql`TRUE`}
            AND ${q.methodId ? Prisma.sql`m.id = ${q.methodId}::uuid` : Prisma.sql`TRUE`}
          GROUP BY m.id, m.name, m.channel, m.status ORDER BY m.name`;
        const data = rows.map((r) => ({
          method: r.name,
          channel: r.channel,
          status: r.status === 'ACTIVE' ? 'Активен' : 'Архив',
          count: Number(r.n),
          amount: money(r.s ?? 0),
        }));
        return {
          ...base,
          nature: 'CASH',
          columns: [
            { key: 'method', label: 'Способ оплаты' },
            { key: 'channel', label: 'Получатель / канал' },
            { key: 'status', label: 'Статус' },
            { key: 'count', label: 'Оплат' },
            { key: 'amount', label: 'Сумма, ₸', money: true },
          ],
          rows: data,
          totals: {
            count: data.reduce((a, r) => a + r.count, 0),
            amount: money(data.reduce((a, r) => a.add(D(r.amount)), ZERO)),
          },
        };
      }
      case 'charges': {
        const rows = await this.prisma.$queryRaw<
          {
            branch: string;
            category: TariffCategory;
            direction: string | null;
            n: bigint;
            amount: Prisma.Decimal;
            adj: Prisma.Decimal;
            paid: Prisma.Decimal;
            voucher: Prisma.Decimal;
          }[]
        >`
          SELECT b.name AS branch, c.category, d.name AS direction, COUNT(*) AS n, SUM(c.amount) AS amount,
                 SUM(COALESCE(adj.s, 0)) AS adj,
                 SUM(COALESCE(pd.s, 0)) AS paid,
                 SUM(c.voucher_funding_amount) AS voucher
          FROM charges c JOIN branches b ON b.id = c.branch_id JOIN tariffs t ON t.id = c.tariff_id
          LEFT JOIN directions d ON d.id = t.direction_id
          LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM charge_adjustments GROUP BY charge_id) adj ON adj.charge_id = c.id
          LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM payment_allocations WHERE revoked_at IS NULL GROUP BY charge_id) pd ON pd.charge_id = c.id
          WHERE ${Prisma.join(chargeFilter, ' AND ')}
            AND c.period BETWEEN date_trunc('month', ${from}::date)::date AND ${to}::date
          GROUP BY b.name, c.category, d.name ORDER BY b.name, c.category`;
        const data = rows.map((r) => {
          const net = D(r.amount).add(D(r.adj));
          return {
            branch: r.branch,
            category: TARIFF_CATEGORY_LABELS[r.category],
            direction: r.direction,
            count: Number(r.n),
            amount: money(r.amount),
            adjusted: money(D(r.adj).neg()),
            net: money(net),
            paid: money(r.paid),
            remaining: money(net.sub(D(r.paid))),
            voucher: money(r.voucher),
          };
        });
        const sumOf = (k: keyof (typeof data)[number]) =>
          money(data.reduce((a, r) => a.add(D(r[k] as string)), ZERO));
        return {
          ...base,
          nature: 'ACCRUAL',
          columns: [
            { key: 'branch', label: 'Филиал' },
            { key: 'category', label: 'Категория' },
            { key: 'direction', label: 'Направление' },
            { key: 'count', label: 'Начислений' },
            { key: 'amount', label: 'Начислено, ₸', money: true },
            { key: 'adjusted', label: 'Перерасчёты и списания, ₸', money: true },
            { key: 'net', label: 'Итого к оплате, ₸', money: true },
            { key: 'paid', label: 'Оплачено (распределено), ₸', money: true },
            { key: 'remaining', label: 'Остаток долга, ₸', money: true },
            { key: 'voucher', label: 'Ваучерное финансирование, ₸', money: true },
          ],
          rows: data,
          totals: {
            count: data.reduce((a, r) => a + r.count, 0),
            amount: sumOf('amount'),
            adjusted: sumOf('adjusted'),
            net: sumOf('net'),
            paid: sumOf('paid'),
            remaining: sumOf('remaining'),
            voucher: sumOf('voucher'),
          },
        };
      }
      case 'receipts': {
        const rows = await this.prisma.$queryRaw<
          {
            number: string;
            paid_on: Date;
            ln: string;
            fn: string;
            mn: string | null;
            code: string;
            branch: string;
            method: string;
            source: string;
            author: string | null;
            amount: Prisma.Decimal;
            allocated: Prisma.Decimal;
          }[]
        >`
          SELECT p.number, p.paid_on, ch.last_name AS ln, ch.first_name AS fn, ch.middle_name AS mn, ch.code,
                 b.name AS branch, m.name AS method, p.source::text AS source, u.full_name AS author, p.amount,
                 COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = p.id AND a.revoked_at IS NULL), 0) AS allocated
          FROM payments p JOIN children ch ON ch.id = p.child_id JOIN branches b ON b.id = p.branch_id
          JOIN payment_methods m ON m.id = p.method_id LEFT JOIN users u ON u.id = p.created_by_id
          WHERE ${Prisma.join(paymentFilter, ' AND ')}
          ORDER BY p.paid_on, p.number`;
        const data: Row[] = rows.map((r) => ({
          number: r.number,
          paidOn: dateOnly(r.paid_on),
          child: `${fullName({ lastName: r.ln, firstName: r.fn, middleName: r.mn })} (${r.code})`,
          branch: r.branch,
          method: r.method,
          source: r.source === 'BANK' ? 'Банк' : 'Ручная',
          author: r.author,
          amount: money(r.amount),
          allocated: money(r.allocated),
          toBalance: money(D(r.amount).sub(D(r.allocated))),
        }));
        return {
          ...base,
          nature: 'CASH',
          columns: [
            { key: 'number', label: 'Номер' },
            { key: 'paidOn', label: 'Дата оплаты' },
            { key: 'child', label: 'Ребёнок' },
            { key: 'branch', label: 'Филиал' },
            { key: 'method', label: 'Способ' },
            { key: 'source', label: 'Источник' },
            { key: 'author', label: 'Добавил' },
            { key: 'amount', label: 'Сумма, ₸', money: true },
            { key: 'allocated', label: 'Распределено, ₸', money: true },
            { key: 'toBalance', label: 'На лицевой счёт, ₸', money: true },
          ],
          rows: data,
          totals: {
            amount: money(rows.reduce((a, r) => a.add(r.amount), ZERO)),
            allocated: money(rows.reduce((a, r) => a.add(r.allocated), ZERO)),
            toBalance: money(rows.reduce((a, r) => a.add(D(r.amount).sub(D(r.allocated))), ZERO)),
          },
        };
      }
      case 'debts':
      case 'accounts': {
        const asOf = endOfDayInstant(to);
        const kidFilter = [
          kids,
          q.organizationId
            ? Prisma.sql`ch.organization_id = ${q.organizationId}::uuid`
            : Prisma.sql`TRUE`,
          q.branchId
            ? Prisma.sql`EXISTS (SELECT 1 FROM child_branches cb WHERE cb.child_id = ch.id AND cb.branch_id = ${q.branchId}::uuid)`
            : Prisma.sql`TRUE`,
          kind === 'debts'
            ? Prisma.sql`f.debt > 0`
            : Prisma.sql`(f.paid - f.allocated - f.refunded + f.acc <> 0 OR f.reserved <> 0)`,
        ];
        const rows = await this.prisma.$queryRaw<
          {
            ln: string;
            fn: string;
            mn: string | null;
            code: string;
            status: string;
            debt: Prisma.Decimal;
            oldest: Date | null;
            balance: Prisma.Decimal;
            reserved: Prisma.Decimal;
          }[]
        >`
          WITH ${this.core.ledgerSql(asOf)}
          SELECT ch.last_name AS ln, ch.first_name AS fn, ch.middle_name AS mn, ch.code, ch.status::text AS status,
                 f.debt, f.oldest, f.paid - f.allocated - f.refunded + f.acc AS balance, f.reserved
          FROM fin f JOIN children ch ON ch.id = f.child_id
          WHERE ${Prisma.join(kidFilter, ' AND ')}
          ORDER BY ch.search_name`;
        const data: Row[] = rows.map((r) => ({
          child: fullName({ lastName: r.ln, firstName: r.fn, middleName: r.mn }),
          code: r.code,
          status: r.status,
          ...(kind === 'debts'
            ? { debt: money(r.debt), oldest: r.oldest ? dateOnly(r.oldest) : null }
            : {
                balance: money(r.balance),
                reserved: money(r.reserved),
                available: money(D(r.balance).sub(D(r.reserved))),
              }),
        }));
        return kind === 'debts'
          ? {
              ...base,
              nature: 'DEBT',
              columns: [
                { key: 'child', label: 'Ребёнок' },
                { key: 'code', label: 'Код' },
                { key: 'status', label: 'Статус' },
                { key: 'debt', label: `Задолженность на ${to}, ₸`, money: true },
                { key: 'oldest', label: 'Самое раннее неоплаченное начисление' },
              ],
              rows: data,
              totals: { debt: money(rows.reduce((a, r) => a.add(r.debt), ZERO)) },
            }
          : {
              ...base,
              nature: 'LIABILITY',
              columns: [
                { key: 'child', label: 'Ребёнок' },
                { key: 'code', label: 'Код' },
                { key: 'status', label: 'Статус' },
                { key: 'balance', label: `Остаток на ${to}, ₸`, money: true },
                { key: 'reserved', label: 'Резерв возвратов, ₸', money: true },
                { key: 'available', label: 'Доступно к зачёту, ₸', money: true },
              ],
              rows: data,
              totals: {
                balance: money(rows.reduce((a, r) => a.add(r.balance), ZERO)),
                reserved: money(rows.reduce((a, r) => a.add(r.reserved), ZERO)),
              },
            };
      }
      case 'refunds': {
        const s = ctx.scopeFilter(PERMISSIONS.FINANCE_REPORTS_READ);
        const orgs = await this.core.organizationsFor(ctx, PERMISSIONS.FINANCE_REPORTS_READ);
        const rows = await this.prisma.refund.findMany({
          where: {
            ...(s.kind === 'scoped'
              ? {
                  OR: [
                    { organizationId: { in: s.organizationIds } },
                    { branchId: { in: s.branchIds } },
                  ],
                }
              : { organizationId: { in: orgs } }),
            ...(q.organizationId ? { organizationId: q.organizationId } : {}),
            ...(q.branchId ? { branchId: q.branchId } : {}),
            requestedAt: { gte: new Date(`${from}T00:00:00+05:00`), lte: endOfDayInstant(to) },
          },
          include: {
            child: { select: { lastName: true, firstName: true, middleName: true, code: true } },
          },
          orderBy: { requestedAt: 'asc' },
        });
        const data: Row[] = rows.map((r) => ({
          number: r.number,
          requestedAt: r.requestedAt.toISOString().slice(0, 10),
          child: r.child ? `${fullName(r.child)} (${r.child.code})` : 'Нераспознанная оплата',
          basis: REFUND_BASIS_LABELS[r.basis],
          status: REFUND_STATUS_LABELS[r.status],
          amount: money(r.amount),
          completedAt: r.completedAt?.toISOString().slice(0, 10) ?? null,
        }));
        return {
          ...base,
          nature: 'LIABILITY',
          columns: [
            { key: 'number', label: 'Номер' },
            { key: 'requestedAt', label: 'Оформлен' },
            { key: 'child', label: 'Ребёнок' },
            { key: 'basis', label: 'Основание' },
            { key: 'status', label: 'Статус' },
            { key: 'amount', label: 'Сумма, ₸', money: true },
            { key: 'completedAt', label: 'Выполнен' },
          ],
          rows: data,
          totals: {
            amount: money(rows.reduce((a, r) => a.add(r.amount), ZERO)),
            done: money(
              rows.filter((r) => r.status === 'DONE').reduce((a, r) => a.add(r.amount), ZERO),
            ),
          },
        };
      }
      case 'reconciliation': {
        const r = await this.reconciliation.run(ctx, {
          organizationId: q.organizationId,
          branchId: q.branchId,
          from,
          to,
        });
        return {
          ...base,
          nature: 'DEBT',
          columns: [
            { key: 'item', label: 'Показатель' },
            { key: 'value', label: 'Сумма, ₸', money: true },
          ],
          rows: [
            { item: 'Входящее: долг', value: r.opening.debt },
            { item: 'Входящее: остаток лицевых счетов', value: r.opening.balance },
            { item: 'Начислено', value: r.flows.charged },
            { item: 'Перерасчёты и списания', value: r.flows.adjusted },
            { item: 'Оплачено', value: r.flows.paid },
            { item: 'Возвращено', value: r.flows.refunded },
            { item: 'Корректировки лицевых счетов', value: r.flows.accountAdjusted },
            { item: 'Левая часть (начислено − перерасчёты − оплачено + входящее)', value: r.left },
            { item: 'Исходящее: долг', value: r.closing.debt },
            { item: 'Исходящее: остаток лицевых счетов', value: r.closing.balance },
            { item: 'Правая часть (долг − остаток)', value: r.right },
            { item: 'Расхождение', value: r.difference },
            ...r.issues.map((i) => ({
              item: `${i.child.fullName} (${i.child.code}): ${i.issues.join('; ')}`,
              value: i.difference,
            })),
          ],
          totals: {
            balanced: r.balanced ? 'Сходится' : 'Есть расхождения',
            checked: r.checkedChildren,
          },
        };
      }
    }
  }

  async excel(ctx: AccessContext, kind: FinanceReportKind, q: FinanceReportQuery) {
    const r = await this.report(ctx, kind, q);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'IZUMRUD';
    const ws = wb.addWorksheet(r.title.slice(0, 31));
    ws.addRow([r.title]).font = { bold: true, size: 13 };
    ws.addRow([
      `Период: ${q.from ?? currentMonth()} — ${q.to ?? today()} · сформировано ${new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}`,
    ]);
    ws.addRow([]);
    const header = ws.addRow(r.columns.map((c) => c.label));
    header.font = { bold: true };
    for (const row of r.rows) {
      ws.addRow(
        r.columns.map((c) => {
          const v = row[c.key];
          // Сумма — из той же строки API (2 знака, округление на сервере), числом для формул Excel.
          return c.money && v !== null && v !== undefined ? Number(v) : (v ?? '');
        }),
      );
    }
    const totals = ws.addRow(
      r.columns.map((c, i) =>
        i === 0
          ? 'Итого'
          : c.key in r.totals
            ? c.money
              ? Number(r.totals[c.key])
              : r.totals[c.key]
            : '',
      ),
    );
    totals.font = { bold: true };
    r.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.money ? 18 : 24;
      if (c.money) col.numFmt = '#,##0.00';
    });
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, fileName: `${kind}-${q.from ?? ym(currentMonth())}-${q.to ?? today()}.xlsx` };
  }
}
