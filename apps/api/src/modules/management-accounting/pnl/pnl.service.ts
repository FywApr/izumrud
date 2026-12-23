import { Injectable } from '@nestjs/common';
import {
  PERMISSIONS,
  PNL_METHODOLOGY_VERSION,
  PNL_QUESTIONS,
  type PnlCorrectionItem,
  type PnlCorrectionsMode,
  type PnlCorrectionsResult,
  type PnlDrillItem,
  type PnlDrillMetric,
  type PnlDrillResult,
  type PnlFigureSet,
  type PnlFixationColumns,
  type PnlFixationInfo,
  type PnlReport,
  type PnlRevenueReport,
  type PnlUnavailable,
  type PnlWarning,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { fullName } from '../../children-parents/shared/normalize.js';
import { D, money } from '../../finance/domain/money.js';
import { nextMonth } from '../../finance/domain/billing.js';
import { FINANCE_TZ } from '../../finance/finance-core.js';
import { ExpenseAllocationService } from '../expenses/expense-allocation.service.js';
import {
  buildPnl,
  withFixationColumns,
  type BuiltPnl,
  type FigureViewOptions,
  type PnlFacts,
} from './pnl-domain.js';
import { enteredInMonth, fixedBefore, PnlFactsRepository } from './pnl-facts.repository.js';
import { resolvePnlScope, type PnlScope } from './pnl-scope.js';
import { findPnlSnapshot, fixationInfo, type LoadedSnapshot } from './pnl-snapshots.js';

const P = PERMISSIONS;
const MAX_CORRECTION_ROWS = 10_000;
const zone = Prisma.raw(`'${FINANCE_TZ}'`);

export function normalizeMonth(raw: string | undefined): string {
  const v = (raw ?? '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])(-01)?$/.test(v))
    throw AppException.validation([
      { field: 'month', messages: ['Месяц: ГГГГ-ММ или ГГГГ-ММ-01'] },
    ]);
  return `${v.slice(0, 7)}-01`;
}

const branchSql = (alias: string, ids: string[] | null): Prisma.Sql =>
  ids === null
    ? Prisma.sql`TRUE`
    : Prisma.sql`${Prisma.raw(alias)}.branch_id IN (${Prisma.join(ids.map((i) => Prisma.sql`${i}::uuid`))})`;

export interface PnlComposed {
  scope: PnlScope;
  month: string;
  organizationName: string;
  live: BuiltPnl;
  liveFacts: PnlFacts;
  snapshot: LoadedSnapshot | null;
  snapBuilt: BuiltPnl | null;
  fixation: PnlFixationInfo | null;
  allocation: { method: 'EQUAL' | 'BY_INCOME' | null; enabled: boolean };
  financeMonthClosed: boolean;
}

/**
 * Управленческий ОПиУ (ТЗ 2.5.16). Доход — начисления за оказанные услуги месяца (метод начисления,
 * ТЗ 2.2.4); оплаты, возвраты, долг, остатки ЛС — справочно. Одна реализация для JSON, Excel, детализации и
 * (позже) каталога конструктора: хук — `PnlService.figures()`.
 */
@Injectable()
export class PnlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facts: PnlFactsRepository,
    private readonly allocation: ExpenseAllocationService,
  ) {}

  private options(scope: PnlScope, allocation: PnlComposed['allocation']): FigureViewOptions {
    return {
      branchIds: scope.branchIds,
      canExpenses: scope.canExpenses,
      canFot: scope.canFot,
      allocation,
    };
  }

  /** Хук для каталога конструктора (analytics/catalog, следующий шаг): показатели ОПиУ в проверенной области. */
  async figures(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string; month: string },
  ): Promise<{ totals: PnlFigureSet; rows: PnlReport['rows'] }> {
    const report = await this.report(ctx, q);
    return { totals: report.totals, rows: report.rows };
  }

  async compose(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string; month: string; version?: number },
  ): Promise<PnlComposed> {
    const month = normalizeMonth(q.month);
    const scope = await resolvePnlScope(this.prisma, ctx, P.PNL_READ, q.organizationId, q.branchId);
    const setting = await this.allocation.get(scope.organizationId);
    const allocation = { method: setting.method, enabled: setting.enabled };
    const liveFacts = await this.facts.collect(scope.organizationId, month, null);
    const live = buildPnl(liveFacts, this.options(scope, allocation));
    const snapshot = await findPnlSnapshot(this.prisma, scope.organizationId, month, q.version);
    let snapBuilt: BuiltPnl | null = null;
    let fixation: PnlFixationInfo | null = null;
    if (snapshot) {
      snapBuilt = buildPnl(snapshot.facts, this.options(scope, allocation));
      fixation = await fixationInfo(this.prisma, snapshot);
    }
    const period = await this.prisma.financePeriod.findUnique({
      where: {
        organizationId_month: {
          organizationId: scope.organizationId,
          month: new Date(`${month}T00:00:00.000Z`),
        },
      },
      select: { status: true },
    });
    return {
      scope,
      month,
      organizationName: liveFacts.organizationName,
      live,
      liveFacts,
      snapshot,
      snapBuilt,
      fixation,
      allocation,
      financeMonthClosed: period?.status === 'CLOSED',
    };
  }

  private unavailable(c: PnlComposed): PnlUnavailable[] {
    const out: PnlUnavailable[] = [
      {
        field: 'chargedQuestioned',
        reason: 'NOT_APPROVED',
        questionId: PNL_QUESTIONS.QUESTIONED,
        message:
          'Колонка «Начислено под вопросом» недоступна: статуса «под вопросом» в финансовой модели нет, методика не утверждена; всё начисленное показано как подтверждённое',
      },
      {
        field: 'paidByDirection',
        reason: 'NOT_DERIVABLE',
        questionId: null,
        message:
          'Оплаты и возвраты не привязаны к услуге: по направлениям не выводятся, только по филиалу',
      },
    ];
    if (!c.scope.canExpenses)
      out.push({
        field: 'expenses',
        reason: 'NO_PERMISSION',
        questionId: null,
        message:
          'Нет права на просмотр расходов в этой области: расходы и финансовый результат не показываются',
      });
    if (!c.scope.canFot)
      out.push({
        field: 'fot',
        reason: c.scope.branchIds === null ? 'NO_PERMISSION' : 'SCOPE',
        questionId: null,
        message:
          c.scope.branchIds === null
            ? 'Нет права на просмотр зарплаты и ФОТ в аналитике: ФОТ и финансовый результат не показываются'
            : 'ФОТ относится к организации, а не к филиалу: нужна область организации',
      });
    if (c.scope.branchIds !== null && c.scope.canExpenses)
      out.push({
        field: 'networkWideExpenses',
        reason: 'SCOPE',
        questionId: null,
        message: 'Общесетевые расходы и итоговый результат видны только в области организации',
      });
    if (!c.allocation.enabled)
      out.push({
        field: 'networkWideAllocation',
        reason: 'NOT_APPROVED',
        questionId: PNL_QUESTIONS.ALLOCATION,
        message:
          'Метод распределения общесетевых расходов не утверждён: расходы показаны отдельной строкой',
      });
    return out;
  }

  private warnings(c: PnlComposed): PnlWarning[] {
    const out: PnlWarning[] = [
      {
        code: 'CLASSIFICATION_NOT_APPROVED',
        questionId: PNL_QUESTIONS.RECOGNITION,
        message:
          'Классификация перерасчётов, списаний долгов и прочих корректировок не утверждена: финансовый результат предварительный',
      },
    ];
    const fot = c.live.fot;
    if (fot && fot.status !== 'POSTED')
      out.push({
        code: 'PAYROLL_NOT_POSTED',
        questionId: null,
        message: 'Зарплата не проведена: период зарплаты не утверждён, ФОТ в расходы не включён',
      });
    if (fot?.status === 'POSTED' && !D(c.live.totals.expensesPayrollManual ?? 0).isZero())
      out.push({
        code: 'PAYROLL_DOUBLE_ACCOUNTING',
        questionId: null,
        message: 'Есть ручной ввод зарплаты при проведённом расчёте: возможен двойной учёт',
      });
    if (!D(c.live.totals.expensesNetworkWide ?? 0).isZero() && !c.allocation.enabled)
      out.push({
        code: 'NETWORK_EXPENSES_NOT_ALLOCATED',
        questionId: PNL_QUESTIONS.ALLOCATION,
        message: 'Общесетевые расходы показаны отдельно и не распределены между филиалами',
      });
    if (!c.financeMonthClosed && c.fixation === null)
      out.push({
        code: 'FINANCE_MONTH_OPEN',
        questionId: PNL_QUESTIONS.FIXATION,
        message: 'Финансовый месяц не закрыт: фиксация возможна, но данные ещё могут меняться',
      });
    return out;
  }

  async report(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string; month: string; version?: number },
  ): Promise<PnlReport> {
    const c = await this.compose(ctx, q);
    const cols = c.snapBuilt ? withFixationColumns(c.live, c.snapBuilt) : null;
    const rows = (cols?.rows ?? c.live.rows).map((r) => ({
      level: r.level,
      branchId: r.branchId,
      branchName: r.branchName,
      directionId: r.directionId,
      directionName: r.directionName,
      resultScope: 'BRANCH_DIRECT' as const,
      figures: r.figures,
      fixation: 'fixation' in r ? (r.fixation as PnlFixationColumns) : null,
    }));
    return {
      organizationId: c.scope.organizationId,
      organizationName: c.organizationName,
      month: c.month,
      basis: 'ACCRUAL',
      methodologyVersion: PNL_METHODOLOGY_VERSION,
      generatedAt: new Date().toISOString(),
      mode: 'LIVE',
      scope: { orgLevel: c.scope.branchIds === null, branchIds: c.scope.branchIds },
      rows,
      totals: c.live.totals,
      totalsFixation: cols?.totals ?? null,
      fot: c.live.fot,
      fotFixation: c.snapBuilt ? { atFixation: c.snapBuilt.fot } : null,
      fixation: c.fixation,
      financeMonthClosed: c.financeMonthClosed,
      positiveBalances: c.live.positiveBalances,
      allocation: {
        method: c.allocation.method,
        enabled: c.allocation.enabled,
        byBranch: c.live.allocation,
      },
      classificationApproved: false,
      unavailable: this.unavailable(c),
      warnings: this.warnings(c),
    };
  }

  /** Исходный снимок (колонка «На дату фиксации») в области пользователя. */
  async snapshotReport(ctx: AccessContext, snapshotId: string): Promise<PnlReport> {
    const row = await this.prisma.analyticsPeriodSnapshot.findUnique({
      where: { id: snapshotId },
      select: { kind: true, organizationId: true, month: true, version: true },
    });
    if (!row || row.kind !== 'PNL' || !row.organizationId)
      throw AppException.notFound('Фиксация не найдена');
    const month = row.month.toISOString().slice(0, 10);
    const c = await this.compose(ctx, {
      organizationId: row.organizationId,
      month,
      version: row.version,
    });
    const snap = c.snapshot as LoadedSnapshot;
    const built = c.snapBuilt as BuiltPnl;
    return {
      organizationId: c.scope.organizationId,
      organizationName: snap.facts.organizationName,
      month,
      basis: 'ACCRUAL',
      methodologyVersion: snap.methodologyVersion,
      generatedAt: snap.fixedAt.toISOString(),
      mode: 'SNAPSHOT',
      scope: { orgLevel: c.scope.branchIds === null, branchIds: c.scope.branchIds },
      rows: built.rows.map((r) => ({
        level: r.level,
        branchId: r.branchId,
        branchName: r.branchName,
        directionId: r.directionId,
        directionName: r.directionName,
        resultScope: 'BRANCH_DIRECT' as const,
        figures: r.figures,
        fixation: null,
      })),
      totals: built.totals,
      totalsFixation: null,
      fot: built.fot,
      fotFixation: null,
      fixation: c.fixation,
      financeMonthClosed: c.financeMonthClosed,
      positiveBalances: built.positiveBalances,
      allocation: {
        method: c.allocation.method,
        enabled: c.allocation.enabled,
        byBranch: built.allocation,
      },
      classificationApproved: false,
      unavailable: this.unavailable(c),
      warnings: [],
    };
  }

  // -------------------------------------------------------------------------------------------
  // Отчёт по выручке для ОПиУ (ТЗ 2.5.16)
  // -------------------------------------------------------------------------------------------
  async revenueReport(
    ctx: AccessContext,
    q: { organizationId?: string; branchId?: string; month: string; version?: number },
  ): Promise<PnlRevenueReport> {
    const r = await this.report(ctx, q);
    return {
      organizationId: r.organizationId,
      organizationName: r.organizationName,
      month: r.month,
      generatedAt: r.generatedAt,
      columns: [
        { key: 'charged', label: 'Начислено (подтверждённое)', unavailable: false },
        { key: 'chargedQuestioned', label: 'Начислено («под вопросом»)', unavailable: true },
        { key: 'discounts', label: 'Скидки', unavailable: false },
        { key: 'recalculations', label: 'Перерасчёты', unavailable: false },
        { key: 'otherAdjustments', label: 'Прочие корректировки', unavailable: false },
        { key: 'paid', label: 'Оплаты', unavailable: false },
        { key: 'refunds', label: 'Возвраты', unavailable: false },
        { key: 'writeOffs', label: 'Списания долгов', unavailable: false },
        {
          key: 'priorPeriodCorrections',
          label: 'Корректировки прошлых периодов',
          unavailable: false,
        },
        { key: 'incomeAfterCorrections', label: 'Доход после корректировок', unavailable: false },
      ],
      rows: r.rows,
      totals: r.totals,
      totalsFixation: r.totalsFixation,
      fixation: r.fixation,
      unavailable: r.unavailable.filter(
        (u) => u.field === 'chargedQuestioned' || u.field === 'paidByDirection',
      ),
      warnings: r.warnings.filter((w) => w.code === 'CLASSIFICATION_NOT_APPROVED'),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Переход к первичным операциям
  // -------------------------------------------------------------------------------------------
  async drill(
    ctx: AccessContext,
    q: {
      organizationId?: string;
      branchId?: string;
      month: string;
      metric: PnlDrillMetric;
      directionId?: string;
      page?: number;
      pageSize?: number;
    },
  ): Promise<PnlDrillResult> {
    const month = normalizeMonth(q.month);
    const scope = await resolvePnlScope(this.prisma, ctx, P.PNL_READ, q.organizationId, q.branchId);
    const org = scope.organizationId;
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 20));
    const metric = q.metric;
    const money2 = (e: string) => Prisma.raw(e);
    void money2;
    const dirFilter = (alias: string): Prisma.Sql => {
      if (!q.directionId) return Prisma.sql`TRUE`;
      if (q.directionId === 'none')
        return Prisma.sql`NOT EXISTS (SELECT 1 FROM tariffs tt WHERE tt.id = ${Prisma.raw(alias)}.tariff_id AND tt.direction_id IS NOT NULL)`;
      return Prisma.sql`EXISTS (SELECT 1 FROM tariffs tt WHERE tt.id = ${Prisma.raw(alias)}.tariff_id AND tt.direction_id = ${q.directionId}::uuid)`;
    };
    const cashMetric = metric === 'PAID' || metric === 'REFUNDS';
    if (q.directionId && (cashMetric || metric.startsWith('EXPENSES') || metric === 'FOT'))
      throw AppException.validation([
        { field: 'directionId', messages: ['Для этого показателя направление не определено'] },
      ]);
    if (
      (metric.startsWith('EXPENSES') && !scope.canExpenses) ||
      (metric === 'FOT' && !scope.canFot) ||
      (metric === 'EXPENSES_NETWORK_WIDE' && scope.branchIds !== null)
    )
      throw AppException.forbidden('Нет права на эти данные в выбранной области');

    const bs = (alias: string) => branchSql(alias, scope.branchIds);
    const mEnd = nextMonth(month);
    const kindIn = (kinds: 'RECALC' | 'OTHER' | 'WRITE_OFF') =>
      kinds === 'RECALC'
        ? Prisma.sql`j.kind::text LIKE 'RECALC\\_%'`
        : kinds === 'WRITE_OFF'
          ? Prisma.sql`j.kind::text = 'WRITE_OFF'`
          : Prisma.sql`(j.kind::text NOT LIKE 'RECALC\\_%' AND j.kind::text <> 'WRITE_OFF')`;
    const chargeBase = (
      amount: Prisma.Sql,
      extra: Prisma.Sql = Prisma.sql`TRUE`,
      joins: Prisma.Sql = Prisma.empty,
    ) => Prisma.sql`
      SELECT 'CHARGE' AS entity, c.id, c.number, c.accrual_date::text AS date, c.branch_id, c.child_id,
             NULL::uuid AS employee_id, 'Начисление' AS label, ${amount} AS amount
      FROM charges c ${joins}
      WHERE c.organization_id = ${org}::uuid AND c.period = ${month}::date AND ${bs('c')} AND ${dirFilter('c')} AND ${extra}`;
    const adjBase = (cls: 'RECALC' | 'OTHER' | 'WRITE_OFF') => Prisma.sql`
      SELECT 'CHARGE_ADJUSTMENT' AS entity, j.id, j.number, (j.created_at AT TIME ZONE ${zone})::date::text AS date,
             j.branch_id, j.child_id, NULL::uuid AS employee_id, j.kind::text AS label, j.amount AS amount
      FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id
      WHERE c.organization_id = ${org}::uuid AND c.period = ${month}::date AND ${bs('c')} AND ${dirFilter('c')} AND ${kindIn(cls)}`;
    let base: Prisma.Sql;
    switch (metric) {
      case 'CHARGED':
        base = chargeBase(Prisma.sql`c.amount`);
        break;
      case 'VOUCHER_FUNDING':
        base = chargeBase(
          Prisma.sql`c.voucher_funding_amount`,
          Prisma.sql`c.voucher_funding_amount <> 0`,
        );
        break;
      case 'DISCOUNTS': {
        const d = Prisma.sql`CASE WHEN (c.calculation->>'discountAmount') ~ '^[0-9]+(\\.[0-9]+)?$' THEN (c.calculation->>'discountAmount')::numeric ELSE 0 END`;
        base = chargeBase(d, Prisma.sql`${d} <> 0`);
        break;
      }
      case 'DEBT': {
        // Суммы корректировок/распределений — предагрегированными LEFT JOIN (один раз на начисление).
        const net = Prisma.sql`(c.amount + COALESCE(adj.s, 0))`;
        const alloc = Prisma.sql`COALESCE(pd.s, 0)`;
        base = chargeBase(
          Prisma.sql`GREATEST(${net} - ${alloc}, 0)`,
          Prisma.sql`${net} - ${alloc} > 0`,
          Prisma.sql`
            LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM charge_adjustments GROUP BY charge_id) adj ON adj.charge_id = c.id
            LEFT JOIN (SELECT charge_id, SUM(amount) AS s FROM payment_allocations WHERE revoked_at IS NULL GROUP BY charge_id) pd ON pd.charge_id = c.id`,
        );
        break;
      }
      case 'RECALCULATIONS':
        base = adjBase('RECALC');
        break;
      case 'OTHER_ADJUSTMENTS':
        base = adjBase('OTHER');
        break;
      case 'WRITE_OFFS':
        base = adjBase('WRITE_OFF');
        break;
      case 'PAID':
        base = Prisma.sql`
          SELECT 'PAYMENT' AS entity, p.id, p.number, p.paid_on::text AS date, p.branch_id, p.child_id,
                 NULL::uuid AS employee_id, 'Оплата' AS label, p.amount AS amount
          FROM payments p
          WHERE p.organization_id = ${org}::uuid AND p.paid_on >= ${month}::date AND p.paid_on < ${mEnd}::date AND ${bs('p')}`;
        break;
      case 'REFUNDS':
        base = Prisma.sql`
          SELECT 'REFUND' AS entity, r.id, r.number, (r.completed_at AT TIME ZONE ${zone})::date::text AS date,
                 r.branch_id, r.child_id, NULL::uuid AS employee_id, 'Возврат' AS label, r.amount AS amount
          FROM refunds r
          WHERE r.organization_id = ${org}::uuid AND r.status = 'DONE' AND ${enteredInMonth('r.completed_at', month)}
            AND ${scope.branchIds === null ? Prisma.sql`TRUE` : bs('r')}`;
        break;
      case 'PRIOR_PERIOD':
        base = Prisma.sql`
          SELECT * FROM (
            SELECT 'CHARGE_ADJUSTMENT' AS entity, j.id, j.number, (j.created_at AT TIME ZONE ${zone})::date::text AS date,
                   j.branch_id, j.child_id, NULL::uuid AS employee_id, j.kind::text AS label, j.amount AS amount
            FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id
            WHERE j.organization_id = ${org}::uuid AND c.period < ${month}::date AND ${bs('j')} AND ${dirFilter('c')}
              AND ${enteredInMonth('j.created_at', month)}
              AND (j.prior_period OR ${fixedBefore('j', 'c.period', 'j.created_at')})
            UNION ALL
            SELECT 'CHARGE', c.id, c.number, (c.created_at AT TIME ZONE ${zone})::date::text, c.branch_id, c.child_id,
                   NULL::uuid, 'Поздно внесённое начисление', c.amount
            FROM charges c
            WHERE c.organization_id = ${org}::uuid AND c.period < ${month}::date AND ${bs('c')} AND ${dirFilter('c')}
              AND ${enteredInMonth('c.created_at', month)} AND ${fixedBefore('c', 'c.period', 'c.created_at')}
          ) u`;
        break;
      case 'EXPENSES_REGISTRY':
      case 'EXPENSES_PAYROLL_MANUAL':
      case 'EXPENSES_NETWORK_WIDE': {
        const kindCond =
          metric === 'EXPENSES_REGISTRY'
            ? Prisma.sql`e.branch_id IS NOT NULL AND NOT e.is_payroll AND ${bs('e')}`
            : metric === 'EXPENSES_PAYROLL_MANUAL'
              ? Prisma.sql`e.branch_id IS NOT NULL AND e.is_payroll AND ${bs('e')}`
              : Prisma.sql`e.branch_id IS NULL`;
        base = Prisma.sql`
          SELECT 'EXPENSE' AS entity, e.id, NULL::varchar AS number, e.expense_date::text AS date, e.branch_id,
                 NULL::uuid AS child_id, NULL::uuid AS employee_id,
                 (SELECT ec.name FROM expense_categories ec WHERE ec.id = e.category_id) AS label, e.amount AS amount
          FROM expenses e
          WHERE e.organization_id = ${org}::uuid AND e.period = ${month}::date AND ${kindCond}`;
        break;
      }
      case 'FOT': {
        const period = await this.prisma.payrollPeriod.findUnique({
          where: {
            organizationId_month: {
              organizationId: org,
              month: new Date(`${month}T00:00:00.000Z`),
            },
          },
          select: { status: true, currentRunId: true },
        });
        const posted =
          period &&
          (period.status === 'APPROVED' || period.status === 'PAID') &&
          period.currentRunId;
        const runId = posted ? period.currentRunId : '00000000-0000-0000-0000-000000000000';
        base = Prisma.sql`
          SELECT 'PAYROLL_STATEMENT' AS entity, s.id, NULL::varchar AS number, s.month::text AS date,
                 NULL::uuid AS branch_id, NULL::uuid AS child_id, s.employee_id,
                 'Ведомость (начислено + налоги работодателя)' AS label,
                 s.accrued + COALESCE((SELECT SUM(l.amount) FROM payroll_lines l WHERE l.statement_id = s.id
                    AND l.block = 'TAX' AND l.basis->>'payer' = 'EMPLOYER' AND l.amount IS NOT NULL), 0) AS amount
          FROM payroll_statements s
          WHERE s.run_id = ${runId}::uuid AND s.organization_id = ${org}::uuid`;
        break;
      }
      default:
        throw AppException.validation([{ field: 'metric', messages: ['Неизвестный показатель'] }]);
    }
    const [tot] = await this.prisma.$queryRaw<{ s: Prisma.Decimal | null; n: bigint }[]>`
      SELECT SUM(q.amount) AS s, COUNT(*) AS n FROM (${base}) q`;
    const rows = await this.prisma.$queryRaw<
      {
        entity: PnlDrillItem['entity'];
        id: string;
        number: string | null;
        date: string;
        branch_id: string | null;
        child_id: string | null;
        employee_id: string | null;
        label: string;
        amount: Prisma.Decimal;
      }[]
    >`SELECT * FROM (${base}) q ORDER BY q.date DESC, q.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const total = Number(tot?.n ?? 0);
    const items = await this.decorate(
      rows.map((r) => ({
        entity: r.entity,
        id: r.id,
        number: r.number,
        date: r.date,
        branchId: r.branch_id,
        childId: r.child_id,
        employeeId: r.employee_id,
        label: r.label,
        amount: money(r.amount),
      })),
    );
    return {
      metric,
      items,
      totalAmount: money(tot?.s ?? 0),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  private async decorate(
    items: {
      entity: PnlDrillItem['entity'];
      id: string;
      number: string | null;
      date: string;
      branchId: string | null;
      childId: string | null;
      employeeId: string | null;
      label: string;
      amount: string;
    }[],
  ): Promise<PnlDrillItem[]> {
    const branchIds = [...new Set(items.map((i) => i.branchId).filter((x): x is string => !!x))];
    const childIds = [...new Set(items.map((i) => i.childId).filter((x): x is string => !!x))];
    const [branches, children] = await Promise.all([
      branchIds.length
        ? this.prisma.branch.findMany({
            where: { id: { in: branchIds } },
            select: { id: true, name: true },
          })
        : [],
      childIds.length
        ? this.prisma.child.findMany({
            where: { id: { in: childIds } },
            select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
          })
        : [],
    ]);
    const bn = new Map(branches.map((b) => [b.id, b.name]));
    const cn = new Map(children.map((c) => [c.id, c]));
    return items.map((i) => {
      const c = i.childId ? cn.get(i.childId) : undefined;
      return {
        ...i,
        branchName: i.branchId ? (bn.get(i.branchId) ?? null) : null,
        childCode: c?.code ?? null,
        childName: c ? fullName(c) : null,
      };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Корректировки прошлых периодов (ТЗ 2.5.16): блок «ребёнок, филиал, исходный месяц, сумма, причина, автор»
  // -------------------------------------------------------------------------------------------
  async corrections(
    ctx: AccessContext,
    q: {
      organizationId?: string;
      branchId?: string;
      month: string;
      mode?: PnlCorrectionsMode;
      version?: number;
      page?: number;
      pageSize?: number;
    },
  ): Promise<PnlCorrectionsResult> {
    const month = normalizeMonth(q.month);
    const mode: PnlCorrectionsMode = q.mode ?? 'ENTERED_IN_MONTH';
    const scope = await resolvePnlScope(this.prisma, ctx, P.PNL_READ, q.organizationId, q.branchId);
    const org = scope.organizationId;
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 20));
    const limitations = [
      'У корректировок начислений нет поля «файл-основание»: показывается причина и автор',
    ];

    let fixation: PnlFixationInfo | null = null;
    let adjWhere: Prisma.Sql;
    let chargeWhere: Prisma.Sql;
    let expWhere: Prisma.Sql | null = null;
    let payrollAfter: Date | null = null;
    if (mode === 'ENTERED_IN_MONTH') {
      adjWhere = Prisma.sql`c.period < ${month}::date AND ${enteredInMonth('j.created_at', month)}
        AND (j.prior_period OR ${fixedBefore('j', 'c.period', 'j.created_at')})`;
      chargeWhere = Prisma.sql`c.period < ${month}::date AND ${enteredInMonth('c.created_at', month)}
        AND ${fixedBefore('c', 'c.period', 'c.created_at')}`;
    } else {
      const snap = await findPnlSnapshot(this.prisma, org, month, q.version);
      if (!snap) throw AppException.notFound('Месяц не зафиксирован');
      fixation = await fixationInfo(this.prisma, snap);
      adjWhere = Prisma.sql`c.period = ${month}::date AND j.created_at > ${snap.fixedAt}`;
      chargeWhere = Prisma.sql`c.period = ${month}::date AND c.created_at > ${snap.fixedAt}`;
      if (scope.canExpenses)
        expWhere = Prisma.sql`e.period = ${month}::date AND e.created_at > ${snap.fixedAt}`;
      if (scope.canFot) payrollAfter = snap.fixedAt;
    }

    type Row = {
      source: PnlCorrectionItem['source'];
      id: string;
      number: string | null;
      kind: string | null;
      child_id: string | null;
      branch_id: string | null;
      source_month: string;
      entered_at: Date;
      entered_month: string;
      amount: Prisma.Decimal;
      reason: string | null;
      author_id: string | null;
      has_file: boolean;
      affects: boolean;
    };
    const adj = await this.prisma.$queryRaw<Row[]>`
      SELECT 'CHARGE_ADJUSTMENT' AS source, j.id, j.number, j.kind::text AS kind, j.child_id, j.branch_id,
             c.period::text AS source_month, j.created_at AS entered_at,
             date_trunc('month', j.created_at AT TIME ZONE ${zone})::date::text AS entered_month,
             j.amount AS amount, j.reason AS reason, j.created_by_id AS author_id, false AS has_file,
             (j.kind::text <> 'WRITE_OFF') AS affects
      FROM charge_adjustments j JOIN charges c ON c.id = j.charge_id
      WHERE j.organization_id = ${org}::uuid AND ${branchSql('j', scope.branchIds)} AND ${adjWhere}
      ORDER BY j.created_at DESC, j.id LIMIT ${MAX_CORRECTION_ROWS + 1}`;
    const late = await this.prisma.$queryRaw<Row[]>`
      SELECT 'LATE_CHARGE' AS source, c.id, c.number, NULL::text AS kind, c.child_id, c.branch_id,
             c.period::text AS source_month, c.created_at AS entered_at,
             date_trunc('month', c.created_at AT TIME ZONE ${zone})::date::text AS entered_month,
             c.amount AS amount, c.reason AS reason, c.created_by_id AS author_id, false AS has_file, true AS affects
      FROM charges c
      WHERE c.organization_id = ${org}::uuid AND ${branchSql('c', scope.branchIds)} AND ${chargeWhere}
      ORDER BY c.created_at DESC, c.id LIMIT ${MAX_CORRECTION_ROWS + 1}`;
    const exp = expWhere
      ? await this.prisma.$queryRaw<Row[]>`
      SELECT 'EXPENSE' AS source, e.id, NULL::text AS number, (SELECT ec.name FROM expense_categories ec WHERE ec.id = e.category_id) AS kind,
             NULL::uuid AS child_id, e.branch_id,
             e.period::text AS source_month, e.created_at AS entered_at,
             date_trunc('month', e.created_at AT TIME ZONE ${zone})::date::text AS entered_month,
             -e.amount AS amount, e.basis AS reason, e.created_by_id AS author_id, (e.file_id IS NOT NULL) AS has_file, true AS affects
      FROM expenses e
      WHERE e.organization_id = ${org}::uuid AND ${expWhere}
        AND (e.branch_id IS NULL AND ${scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`FALSE`}
             OR e.branch_id IS NOT NULL AND ${branchSql('e', scope.branchIds)})
      ORDER BY e.created_at DESC, e.id LIMIT ${MAX_CORRECTION_ROWS + 1}`
      : [];
    const all: Row[] = [...adj, ...late, ...exp];

    if (payrollAfter) {
      const period = await this.prisma.payrollPeriod.findUnique({
        where: {
          organizationId_month: { organizationId: org, month: new Date(`${month}T00:00:00.000Z`) },
        },
        select: { id: true, status: true, approvedAt: true },
      });
      if (
        period &&
        (period.status === 'APPROVED' || period.status === 'PAID') &&
        period.approvedAt &&
        period.approvedAt > payrollAfter
      ) {
        const facts = await this.facts.collect(org, month, null);
        all.push({
          source: 'PAYROLL_POSTING',
          id: period.id,
          number: null,
          kind: null,
          child_id: null,
          branch_id: null,
          source_month: month,
          entered_at: period.approvedAt,
          entered_month: `${period.approvedAt.toISOString().slice(0, 7)}-01`,
          amount: new Prisma.Decimal(facts.fot.total).neg(),
          reason: 'Зарплата проведена после фиксации',
          author_id: null,
          has_file: false,
          affects: true,
        });
      }
    }
    if (all.length > MAX_CORRECTION_ROWS)
      throw AppException.validation([
        { field: 'branchId', messages: ['Слишком много записей: уточните филиал'] },
      ]);
    all.sort((a, b) => b.entered_at.getTime() - a.entered_at.getTime() || a.id.localeCompare(b.id));
    const totalAmount = all.reduce((s, r) => (r.affects ? s.add(D(r.amount)) : s), D(0));
    const slice = all.slice((page - 1) * pageSize, page * pageSize);

    const branchIds = [...new Set(slice.map((r) => r.branch_id).filter((x): x is string => !!x))];
    const childIds = [...new Set(slice.map((r) => r.child_id).filter((x): x is string => !!x))];
    const authorIds = [...new Set(slice.map((r) => r.author_id).filter((x): x is string => !!x))];
    const [branches, children, authors] = await Promise.all([
      this.prisma.branch.findMany({
        where: { id: { in: branchIds } },
        select: { id: true, name: true },
      }),
      this.prisma.child.findMany({
        where: { id: { in: childIds } },
        select: { id: true, code: true, lastName: true, firstName: true, middleName: true },
      }),
      this.prisma.user.findMany({
        where: { id: { in: authorIds } },
        select: { id: true, fullName: true },
      }),
    ]);
    const bn = new Map(branches.map((b) => [b.id, b.name]));
    const cn = new Map(children.map((c) => [c.id, c]));
    const an = new Map(authors.map((a) => [a.id, a]));
    const items: PnlCorrectionItem[] = slice.map((r) => {
      const child = r.child_id ? cn.get(r.child_id) : undefined;
      const author = r.author_id ? an.get(r.author_id) : undefined;
      return {
        source: r.source,
        sourceId: r.id,
        number: r.number,
        kind: r.kind,
        childId: r.child_id,
        childCode: child?.code ?? null,
        childName: child ? fullName(child) : null,
        branchId: r.branch_id,
        branchName: r.branch_id ? (bn.get(r.branch_id) ?? null) : null,
        sourceMonth: r.source_month,
        enteredMonth: r.entered_month,
        enteredAt: r.entered_at.toISOString(),
        amount: money(r.amount),
        reason: r.reason,
        author: author ? { id: author.id, fullName: author.fullName } : null,
        affectsResult: r.affects,
        hasBasisFile: r.has_file,
      };
    });
    return {
      mode,
      items,
      totalAmount: money(totalAmount),
      fixation,
      limitations,
      meta: {
        page,
        pageSize,
        total: all.length,
        totalPages: Math.ceil(all.length / pageSize),
      },
    };
  }
}
