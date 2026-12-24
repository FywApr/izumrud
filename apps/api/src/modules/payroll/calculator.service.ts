import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { KPI_CODES, type KpiCode, type PayrollWarning } from '@izumrud/shared';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ClientWorkMetricsService } from '../analytics/client-work-metrics.service.js';
import { AnalyticsSettingsService } from '../analytics/analytics-settings.service.js';
import { monthEnd } from '../finance/domain/billing.js';
import { D, Decimal, ZERO, sum } from '../finance/domain/money.js';
import { SubstitutionsService } from '../schedule/substitutions.service.js';
import { AttributionService } from './attribution/attribution.service.js';
import {
  assembleStatement,
  buildCoachLines,
  buildFixedLines,
  buildOneOffLine,
  buildPieceKpiLines,
  buildSubstitutionLine,
  coachBlockOfCategory,
  computeBasisItem,
  computeExpectedSummary,
  computeStudentDebt,
  limitReversals,
  type AdjustmentCalcInput,
  type BasisOut,
  type CalcLine,
  type CalcPayType,
  type ExpectedRow,
  type KpiFactState,
  type RateInfo,
  type StatementResult,
  type TaxRuleCalcInput,
} from './domain/calculation.js';
import { mergeMotivation, type MotivationOverrides } from './domain/motivation.js';
import { toParams } from './settings/motivation.service.js';
import { normalizeKpiOverrides } from './settings/pay-terms.service.js';
import { RatesService } from './settings/rates.service.js';

type Db = Prisma.TransactionClient | PrismaService;

export const ALGORITHM_VERSION = 'b8-1';
const asDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
const ymd = (s: string) => `${s.slice(0, 7)}-01`;

export interface StatementPlan {
  employeeId: string;
  payType: CalcPayType | null;
  result: StatementResult;
  expectedIfAllPaid: Decimal;
  actualBasis: Decimal;
  difference: Decimal;
  snapshot: Record<string, unknown>;
}

export interface CalculationPlan {
  statements: StatementPlan[];
  warnings: PayrollWarning[];
  priorStamp: string;
  digest: string;
  unresolvedCount: number;
}

/** Отметка утверждённых периодов организации (защита от двойного учёта дельты при утверждении). */
export async function priorStampOf(db: Db, organizationId: string, month: string): Promise<string> {
  const rows = await db.payrollPeriod.findMany({
    where: {
      organizationId,
      status: { in: ['APPROVED', 'PAID'] },
      month: { not: asDate(month) },
    },
    select: { id: true, approvedAt: true, currentRunId: true },
    orderBy: { id: 'asc' },
  });
  return createHash('sha256')
    .update(rows.map((r) => `${r.id}:${r.currentRunId}:${r.approvedAt?.toISOString()}`).join('|'))
    .digest('hex');
}

/**
 * Расчёт зарплаты организации за месяц на момент `cutoff` (ТЗ 2.3.10–2.3.17). Ничего не пишет: результат —
 * план ведомостей, который сохраняет RunsService (или отбрасывает предпросмотр). Чтения идут в переданном
 * клиенте `db` (транзакция запуска), кроме метрик KPI (B7), которые читают текущее состояние БД.
 */
@Injectable()
export class CalculatorService {
  constructor(
    private readonly attribution: AttributionService,
    private readonly rates: RatesService,
    private readonly substitutions: SubstitutionsService,
    private readonly metrics: ClientWorkMetricsService,
    private readonly analyticsSettings: AnalyticsSettingsService,
  ) {}

  async calculate(
    db: Db,
    organizationId: string,
    month: string,
    cutoff: Date,
  ): Promise<CalculationPlan> {
    const m01 = asDate(month);
    const mEnd = monthEnd(month);
    const warnings: PayrollWarning[] = [];

    // ---------------------------------------------------------- утверждённые периоды (дельта-метод)
    const approved = await db.payrollPeriod.findMany({
      where: { organizationId, status: { in: ['APPROVED', 'PAID'] }, month: { not: m01 } },
      select: { month: true, currentRunId: true },
    });
    const approvedRunIds = approved.map((p) => p.currentRunId).filter((x): x is string => !!x);
    const firstApproved = approved.length
      ? approved.map((p) => dateOnly(p.month)).sort()[0]!
      : null;
    const priorStamp = await priorStampOf(db, organizationId, month);

    // ---------------------------------------------------------- начисления: месяц + прошлые с дельтой
    const priorChargeIds = firstApproved
      ? (
          await db.$queryRaw<{ id: string }[]>`
            SELECT DISTINCT c.id FROM charges c
            JOIN payment_allocations a ON a.charge_id = c.id
            WHERE c.organization_id = ${organizationId}::uuid
              AND c.period >= ${firstApproved}::date AND c.period < ${month}::date
              AND a.created_at <= ${cutoff}
              AND (a.revoked_at IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM payroll_basis_items b
                JOIN payroll_statements s ON s.id = b.statement_id
                WHERE b.allocation_id = a.id AND s.run_id = ANY(${approvedRunIds}::uuid[])))`
        ).map((r) => r.id)
      : [];
    const where: Prisma.ChargeWhereInput = {
      organizationId,
      OR: [{ period: m01 }, ...(priorChargeIds.length ? [{ id: { in: priorChargeIds } }] : [])],
    };
    const attr = await this.attribution.compute(where, cutoff, db);
    const categoryOf = new Map(attr.rows.map((r) => [r.id, r.category]));

    // Σ по ключу (распределение, тренер) на cutoff.
    const keyed = new Map<
      string,
      {
        allocationId: string;
        coachId: string;
        chargeId: string;
        childId: string;
        period: string;
        amount: Decimal;
      }
    >();
    for (const l of attr.result.lines) {
      if (l.kind !== 'ALLOCATION') continue;
      const k = `${l.sourceId}|${l.coachId}`;
      const cur = keyed.get(k);
      if (cur) cur.amount = cur.amount.add(l.amount);
      else
        keyed.set(k, {
          allocationId: l.sourceId,
          coachId: l.coachId,
          chargeId: l.chargeId,
          childId: l.childId,
          period: l.chargePeriod,
          amount: l.amount,
        });
    }
    // Уже учтено в утверждённых периодах.
    const chargeIds = attr.rows.map((r) => r.id);
    const priorItems =
      approvedRunIds.length && chargeIds.length
        ? await db.payrollBasisItem.findMany({
            where: {
              statement: { runId: { in: approvedRunIds } },
              chargeId: { in: chargeIds },
              allocationId: { not: null },
            },
            select: {
              allocationId: true,
              coachId: true,
              chargeId: true,
              childId: true,
              chargePeriod: true,
              earnedAmount: true,
              deferredAmount: true,
            },
          })
        : [];
    const priorByKey = new Map<string, Decimal>();
    for (const p of priorItems) {
      const k = `${p.allocationId}|${p.coachId}`;
      priorByKey.set(k, (priorByKey.get(k) ?? ZERO).add(p.earnedAmount).add(p.deferredAmount));
      if (!keyed.has(k) && p.coachId && p.allocationId && p.chargeId)
        keyed.set(k, {
          allocationId: p.allocationId,
          coachId: p.coachId,
          chargeId: p.chargeId,
          childId: p.childId ?? '',
          period: p.chargePeriod ? dateOnly(p.chargePeriod) : month,
          amount: ZERO,
        });
    }

    // ---------------------------------------------------------- сопоставление тренер → сотрудник
    const coachIds = [...new Set([...keyed.values()].map((k) => k.coachId))];
    const confirmedSubs = await this.substitutions.confirmedForPayroll(
      { from: firstApproved ?? month, to: mEnd, organizationId, cutoff },
      db,
    );
    // ПО1 (ADR-088): оплата замены — только за занятие «Проведено» (отмечены все дети состава, состав не
    // пуст). Занятия, не достигшие этого статуса, попадут в расчёт, когда будут отмечены; утверждённые
    // периоды не переписываются (уже учтённые замены ниже пропускаются по `subDone`).
    const heldLessons = await this.substitutions.heldLessonIds(
      [...new Set(confirmedSubs.map((s) => s.lessonId))],
      db,
    );
    const subs = confirmedSubs.filter((s) => heldLessons.has(s.lessonId));
    if (subs.length < confirmedSubs.length)
      warnings.push({
        code: 'SUBSTITUTION_AWAITING_MARKS',
        severity: 'INFO',
        message: `Замен не учтено, пока по занятию не отмечены все дети: ${confirmedSubs.length - subs.length}`,
      });
    const allCoachIds = [
      ...new Set([...coachIds, ...subs.flatMap((s) => [s.replacedCoachId, s.substituteCoachId])]),
    ];
    const coaches = allCoachIds.length
      ? await db.coach.findMany({
          where: { id: { in: allCoachIds }, organizationId },
          select: { id: true, employeeId: true, fullName: true },
        })
      : [];
    const employeeOfCoach = new Map(coaches.map((c) => [c.id, c.employeeId]));
    for (const c of coachIds) {
      if (!employeeOfCoach.get(c))
        warnings.push({
          code: 'COACH_NO_EMPLOYEE',
          severity: 'BLOCKING',
          coachId: c,
          message:
            'Тренер с оплатами не связан с карточкой сотрудника: база не может быть начислена',
        });
    }

    // ---------------------------------------------------------- условия оплаты и справочники
    const terms = await db.payrollPayTerm.findMany({
      where: {
        organizationId,
        validFrom: { lte: m01 },
        OR: [{ validTo: null }, { validTo: { gte: m01 } }],
      },
    });
    const termOf = new Map(terms.map((t) => [t.employeeId, t]));
    const oneOffRows = await db.payrollOneOffItem.findMany({
      where: { organizationId, month: m01, cancelledAt: null },
      include: { itemType: { select: { name: true, approvedAt: true, status: true } } },
      orderBy: { id: 'asc' },
    });
    const adjRows = await db.payrollAdjustment.findMany({
      where: { organizationId, targetMonth: m01 },
      orderBy: { id: 'asc' },
    });
    const taxRows = await db.payrollTaxRule.findMany({
      where: { organizationId, status: 'ACTIVE' },
      include: {
        versions: {
          where: { validFrom: { lte: m01 }, OR: [{ validTo: null }, { validTo: { gte: m01 } }] },
        },
      },
    });
    const taxRules: TaxRuleCalcInput[] = [];
    for (const r of taxRows) {
      const v = r.versions[0];
      if (!v) continue;
      taxRules.push({
        ruleId: r.id,
        name: r.name,
        versionId: v.id,
        approved: v.approvedAt !== null,
        baseRef: v.baseRef,
        valueMode: v.valueMode,
        amount: v.amountValue,
        percent: v.percentValue,
        payer: v.payer,
      });
    }

    const employeeIds = new Set<string>(terms.map((t) => t.employeeId));
    for (const k of keyed.values()) {
      const e = employeeOfCoach.get(k.coachId);
      if (e) employeeIds.add(e);
    }
    for (const s of subs) {
      const a = employeeOfCoach.get(s.substituteCoachId);
      const b = employeeOfCoach.get(s.replacedCoachId);
      if (a) employeeIds.add(a);
      if (b) employeeIds.add(b);
    }
    for (const o of oneOffRows) employeeIds.add(o.employeeId);
    for (const a of adjRows) employeeIds.add(a.employeeId);

    const employees = await db.employee.findMany({
      where: { id: { in: [...employeeIds] }, organizationId },
      select: { id: true, userId: true, hiredOn: true, dismissedOn: true },
    });
    const empOf = new Map(employees.map((e) => [e.id, e]));

    // Ставки — кэш по (сотрудник, месяц).
    const rateCache = new Map<string, Awaited<ReturnType<RatesService['resolve']>>>();
    const rateFor = async (
      employeeId: string,
      rateMonth: string,
      kind: string,
    ): Promise<RateInfo | null> => {
      const key = `${employeeId}|${rateMonth}`;
      let list = rateCache.get(key);
      if (!list) {
        list = await this.rates.resolve(db, organizationId, employeeId, rateMonth);
        rateCache.set(key, list);
      }
      const e = list.find((x) => x.lessonKind === kind);
      if (!e?.rate || !e.source) return null;
      return {
        mode: e.rate.rateMode,
        percent: e.rate.percentValue ? new Decimal(e.rate.percentValue) : null,
        amount: e.rate.amountValue ? new Decimal(e.rate.amountValue) : null,
        source: e.source,
        versionId: e.rate.id,
      };
    };

    // ---------------------------------------------------------- вклад тренеров
    const outsByEmployee = new Map<string, BasisOut[]>();
    const expectedRows = new Map<string, ExpectedRow[]>();
    const rateSnapshots = new Map<string, Record<string, unknown>>();
    for (const k of [...keyed.values()].sort((a, b) =>
      `${a.allocationId}|${a.coachId}`.localeCompare(`${b.allocationId}|${b.coachId}`),
    )) {
      const employeeId = employeeOfCoach.get(k.coachId);
      if (!employeeId) continue;
      const term = termOf.get(employeeId);
      if (!term || term.payType !== 'PERCENT_OF_PAYMENTS') continue;
      const category = categoryOf.get(k.chargeId);
      const block = category ? coachBlockOfCategory(category) : null;
      const rate = block ? await rateFor(employeeId, ymd(k.period), block) : null;
      const out = computeBasisItem({
        allocationId: k.allocationId,
        coachId: k.coachId,
        chargeId: k.chargeId,
        childId: k.childId,
        block,
        chargePeriod: ymd(k.period),
        attributed: k.amount,
        prior: priorByKey.get(`${k.allocationId}|${k.coachId}`) ?? ZERO,
        rate,
      });
      if (!out) continue;
      const list = outsByEmployee.get(employeeId) ?? [];
      list.push(out);
      outsByEmployee.set(employeeId, list);
      if (block && rate)
        rateSnapshots.set(`${employeeId}|${block}|${ymd(k.period)}`, {
          employeeId,
          kind: block,
          month: ymd(k.period),
          source: rate.source,
          versionId: rate.versionId,
          percent: rate.percent?.toFixed(4) ?? null,
        });
    }
    for (const b of attr.result.breakdown) {
      const employeeId = employeeOfCoach.get(b.coachId);
      if (!employeeId) continue;
      const category = categoryOf.get(b.chargeId);
      const block = category ? coachBlockOfCategory(category) : null;
      const rate = block ? await rateFor(employeeId, ymd(b.chargePeriod), block) : null;
      const list = expectedRows.get(employeeId) ?? [];
      list.push({ chargePeriod: ymd(b.chargePeriod), expected: b.expected, paid: b.paid, rate });
      expectedRows.set(employeeId, list);
    }

    // ---------------------------------------------------------- замены (по одной на занятие)
    const subIds = subs.map((s) => s.substitutionId);
    const subPrior =
      approvedRunIds.length && subIds.length
        ? await db.payrollBasisItem.findMany({
            where: { substitutionId: { in: subIds }, statement: { runId: { in: approvedRunIds } } },
            select: { substitutionId: true, employeeId: true },
          })
        : [];
    const subDone = new Set(subPrior.map((p) => `${p.substitutionId}|${p.employeeId}`));
    const subLines = new Map<string, CalcLine[]>();
    for (const s of subs) {
      const lessonMonth = ymd(s.date);
      const earnerEmp = employeeOfCoach.get(s.substituteCoachId) ?? null;
      const lostEmp = employeeOfCoach.get(s.replacedCoachId) ?? null;
      if (!earnerEmp)
        warnings.push({
          code: 'COACH_NO_EMPLOYEE',
          severity: 'BLOCKING',
          coachId: s.substituteCoachId,
          message:
            'Замещающий тренер не связан с карточкой сотрудника: замена не может быть начислена',
        });
      const rate = earnerEmp ? await rateFor(earnerEmp, lessonMonth, 'SUBSTITUTION') : null;
      const ref = rate?.mode === 'FIXED_AMOUNT' ? rate.amount : null;
      if (earnerEmp && !subDone.has(`${s.substitutionId}|${earnerEmp}`)) {
        const l = subLines.get(earnerEmp) ?? [];
        l.push(
          buildSubstitutionLine(
            month,
            {
              substitutionId: s.substitutionId,
              lessonId: s.lessonId,
              lessonDate: s.date,
              role: 'EARNED',
              rate,
              counterpartCoachId: s.replacedCoachId,
              coachId: s.substituteCoachId,
            },
            ref,
          ),
        );
        subLines.set(earnerEmp, l);
      }
      if (lostEmp && !subDone.has(`${s.substitutionId}|${lostEmp}`)) {
        const l = subLines.get(lostEmp) ?? [];
        l.push(
          buildSubstitutionLine(
            month,
            {
              substitutionId: s.substitutionId,
              lessonId: s.lessonId,
              lessonDate: s.date,
              role: 'LOST',
              rate: null,
              counterpartCoachId: s.substituteCoachId,
              coachId: s.replacedCoachId,
            },
            ref,
          ),
        );
        subLines.set(lostEmp, l);
      }
    }

    // ---------------------------------------------------------- ведомости
    const retentionTarget = (await this.analyticsSettings.get(organizationId))
      .retentionTargetPercent;
    const planRows = await db.payrollKpiPlan.findMany({ where: { organizationId, period: m01 } });
    const statements: StatementPlan[] = [];
    for (const employeeId of [...employeeIds].sort()) {
      const emp = empOf.get(employeeId);
      if (!emp) continue;
      const term = termOf.get(employeeId) ?? null;
      const payType = (term?.payType ?? null) as CalcPayType | null;
      const empWarnings: PayrollWarning[] = [];
      const snapshot: Record<string, unknown> = {
        algorithm: ALGORITHM_VERSION,
        cutoff: cutoff.toISOString(),
        payTermId: term?.id ?? null,
        payTermValidFrom: term ? dateOnly(term.validFrom) : null,
      };
      if (emp.hiredOn > m01 || (emp.dismissedOn && emp.dismissedOn <= asDate(mEnd)))
        empWarnings.push({
          code: 'PRORATION_NOT_APPROVED',
          severity: 'INFO',
          employeeId,
          message: 'Неполный месяц работы: пропорция оклада не утверждена, оклад не изменён',
        });

      let payLines: CalcLine[] = [];
      let salaryForTax: { mode: 'NONE' | 'FIXED' | 'PERCENT'; value: Decimal | null } = {
        mode: term?.salaryForTaxMode ?? 'NONE',
        value:
          term?.salaryForTaxMode === 'FIXED'
            ? term.salaryForTaxAmount
            : term?.salaryForTaxMode === 'PERCENT'
              ? term.salaryForTaxPercent
              : null,
      };
      let summary = { expectedIfAllPaid: ZERO, actualBasis: ZERO, difference: ZERO };
      if (payType === 'FIXED') {
        payLines = buildFixedLines(term!.baseSalary);
      } else if (payType === 'PERCENT_OF_PAYMENTS') {
        // З1: удержания за отозванные оплаты не уводят итог тренера ниже 0; остаток переносится (Q-FB17-18).
        const limited = limitReversals(outsByEmployee.get(employeeId) ?? []);
        payLines = buildCoachLines(month, limited.outs);
        if (limited.carried.gt(0)) {
          empWarnings.push({
            code: 'REVERSAL_CARRIED',
            severity: 'INFO',
            employeeId,
            message:
              'Удержание за возвраты и перерасчёты превышает базу месяца: неудержанный остаток перенесён на следующий период',
            params: { carried: limited.carried.toFixed(2) },
          });
          snapshot.reversalCarried = limited.carried.toFixed(2);
        }
        summary = computeExpectedSummary(month, expectedRows.get(employeeId) ?? []);
        // Замораживается в снимке ведомости (на сумму к выплате не влияет).
        snapshot.studentDebt = computeStudentDebt(
          month,
          expectedRows.get(employeeId) ?? [],
        ).toFixed(2);
        snapshot.rates = [...rateSnapshots.values()].filter((r) => r.employeeId === employeeId);
      } else if (payType === 'PIECE_KPI') {
        const r = await this.pieceKpi(
          db,
          organizationId,
          term!,
          emp,
          month,
          cutoff,
          retentionTarget,
          planRows,
        );
        payLines = r.lines;
        salaryForTax = r.salaryForTax;
        snapshot.motivation = r.snapshot;
      }

      const oneOffs = oneOffRows
        .filter((o) => o.employeeId === employeeId)
        .map((o) =>
          buildOneOffLine({
            id: o.id,
            kind: o.kind,
            amount: o.amount,
            reason: o.reason,
            itemTypeName: o.itemType?.name ?? null,
            approved:
              !o.itemType || (o.itemType.approvedAt !== null && o.itemType.status === 'ACTIVE'),
          }),
        );
      const adjustments: AdjustmentCalcInput[] = adjRows
        .filter((a) => a.employeeId === employeeId)
        .map((a) => ({
          id: a.id,
          lineKey: a.lineKey,
          sourceMonth: dateOnly(a.sourceMonth),
          targetMonth: dateOnly(a.targetMonth),
          oldValue: a.oldValue,
          newValue: a.newValue,
          delta: a.delta,
          reason: a.reason,
        }));
      snapshot.taxVersions = taxRules.map((t) => ({
        ruleId: t.ruleId,
        versionId: t.versionId,
        approved: t.approved,
      }));
      const result = assembleStatement({
        month,
        employeeId,
        payType,
        payLines,
        substitutionLines: subLines.get(employeeId) ?? [],
        oneOffs,
        adjustments,
        taxRules,
        salaryForTax,
      });
      result.warnings.push(...empWarnings);
      snapshot.warnings = result.warnings;
      statements.push({
        employeeId,
        payType,
        result,
        expectedIfAllPaid: summary.expectedIfAllPaid,
        actualBasis: summary.actualBasis,
        difference: summary.difference,
        snapshot,
      });
    }
    for (const s of statements)
      warnings.push(...s.result.warnings.filter((w) => w.severity === 'BLOCKING'));

    const unresolvedCount =
      statements.reduce(
        (n, s) =>
          n +
          s.result.lines.filter((l) =>
            ['RATE_MISSING', 'RATE_MODE_UNSUPPORTED', 'SALARY_MISSING', 'NO_PAY_TERMS'].includes(
              l.status,
            ),
          ).length,
        0,
      ) + warnings.length;
    const dedup = new Map(
      warnings.map((w) => [`${w.code}|${w.employeeId}|${w.coachId}|${w.message}`, w]),
    );
    return {
      statements,
      warnings: [...dedup.values()],
      priorStamp,
      digest: digestOf(statements, [...dedup.values()]),
      unresolvedCount,
    };
  }

  private async pieceKpi(
    db: Db,
    organizationId: string,
    term: Prisma.PayrollPayTermGetPayload<object>,
    emp: { id: string; userId: string | null },
    month: string,
    cutoff: Date,
    retentionTarget: string,
    planRows: { employeeId: string; kpi: KpiCode; plan: Decimal }[],
  ) {
    const m01 = asDate(month);
    const version = term.motivationTemplateId
      ? await db.payrollMotivationTemplateVersion.findFirst({
          where: {
            templateId: term.motivationTemplateId,
            organizationId,
            validFrom: { lte: m01 },
            OR: [{ validTo: null }, { validTo: { gte: m01 } }],
          },
          include: { kpi: true },
        })
      : null;
    const template = version
      ? toParams(version)
      : {
          baseSalary: ZERO,
          plannedWorkHours: null,
          percentBonusRate: ZERO,
          voucherChildBonus: ZERO,
          salaryForTaxMode: 'NONE' as const,
          salaryForTaxValue: null,
          kpi: Object.fromEntries(
            KPI_CODES.map((c) => [
              c,
              { enabled: false, plan: ZERO, weightPercent: ZERO, fund: ZERO },
            ]),
          ) as never,
        };
    const o = normalizeKpiOverrides(term.kpiOverrides);
    const overrides: MotivationOverrides = {
      baseSalary: term.baseSalary,
      plannedWorkHours: term.plannedWorkHours,
      percentBonusRate: term.percentBonusRate,
      voucherChildBonus: term.voucherChildBonus,
      ...(term.salaryForTaxMode !== 'NONE'
        ? {
            salaryForTaxMode: term.salaryForTaxMode,
            salaryForTaxValue:
              term.salaryForTaxMode === 'FIXED'
                ? term.salaryForTaxAmount
                : term.salaryForTaxPercent,
          }
        : {}),
      kpi: Object.fromEntries(
        Object.entries(o).map(([k, v]) => [
          k,
          {
            ...(v.enabled !== undefined ? { enabled: v.enabled } : {}),
            ...(v.plan !== undefined ? { plan: new Decimal(v.plan) } : {}),
            ...(v.weightPercent !== undefined
              ? { weightPercent: new Decimal(v.weightPercent) }
              : {}),
            ...(v.fund !== undefined ? { fund: new Decimal(v.fund) } : {}),
          },
        ]),
      ),
    };
    const plans: Partial<Record<KpiCode, Decimal>> = {};
    for (const p of planRows) if (p.employeeId === emp.id) plans[p.kpi] = p.plan;
    const motivation = mergeMotivation(template, overrides, plans);

    // Факты KPI (B7): удержание, продление, своевременная оплата; остальные — методика не утверждена.
    const kpi = {} as Record<KpiCode, { fact: Decimal; state: KpiFactState }>;
    for (const c of KPI_CODES) kpi[c] = { fact: ZERO, state: 'METHOD_NOT_APPROVED' };
    const anyEnabled = KPI_CODES.some((c) => motivation.kpi[c].enabled);
    if (anyEnabled) {
      if (!emp.userId) {
        for (const c of ['RETENTION', 'RENEWAL', 'TIMELY_PAYMENT'] as const)
          kpi[c] = { fact: ZERO, state: 'NO_DATA' };
      } else {
        const filter = { organizationId, branchIds: null, adminId: emp.userId };
        const facts = await this.metrics.kpiFacts(filter, month, monthEnd(month), retentionTarget);
        const timely = await this.metrics.timelyPayment(filter, month.slice(0, 7));
        const pick = (m: {
          status: string;
          percent: string | null;
        }): { fact: Decimal; state: KpiFactState } =>
          m.status === 'OK' && m.percent !== null
            ? { fact: new Decimal(m.percent), state: 'OK' }
            : {
                fact: ZERO,
                state: m.status === 'METHOD_NOT_APPROVED' ? 'METHOD_NOT_APPROVED' : 'NO_DATA',
              };
        kpi.RETENTION = pick(facts.retention);
        kpi.RENEWAL = pick(facts.renewal);
        kpi.TIMELY_PAYMENT = pick(timely);
      }
    }

    let payments = ZERO;
    let refunds = ZERO;
    let voucherChildren = 0;
    if (emp.userId && motivation.percentBonusRate.gt(0)) {
      const mainCats = ['GROUP', 'VOUCHER', 'VOUCHER_WITH_SURCHARGE'];
      const p = await db.$queryRaw<{ s: Prisma.Decimal | null }[]>`
        SELECT COALESCE(SUM(a.amount), 0) AS s
        FROM payment_allocations a
        JOIN charges c ON c.id = a.charge_id
        WHERE c.organization_id = ${organizationId}::uuid AND c.period = ${month}::date
          AND c.category::text = ANY(${mainCats}::text[])
          AND a.created_at <= ${cutoff} AND (a.revoked_at IS NULL OR a.revoked_at > ${cutoff})
          AND EXISTS (SELECT 1 FROM child_responsible_admins r
            WHERE r.child_id = a.child_id AND r.user_id = ${emp.userId}::uuid
              AND r.valid_from <= a.created_at AND (r.valid_to IS NULL OR r.valid_to > a.created_at))`;
      payments = D(p[0]?.s);
      const r = await db.$queryRaw<{ s: Prisma.Decimal | null }[]>`
        SELECT COALESCE(SUM(f.amount), 0) AS s FROM refunds f
        WHERE f.organization_id = ${organizationId}::uuid AND f.status = 'DONE'
          AND f.completed_at >= ${month}::date AND f.completed_at < (${month}::date + interval '1 month')
          AND f.completed_at <= ${cutoff}
          AND EXISTS (SELECT 1 FROM child_responsible_admins r
            WHERE r.child_id = f.child_id AND r.user_id = ${emp.userId}::uuid
              AND r.valid_from <= f.completed_at AND (r.valid_to IS NULL OR r.valid_to > f.completed_at))`;
      refunds = D(r[0]?.s);
    }
    if (emp.userId && motivation.voucherChildBonus.gt(0)) {
      const v = await db.$queryRaw<{ n: bigint }[]>`
        SELECT COUNT(DISTINCT c.child_id) AS n FROM charges c
        WHERE c.organization_id = ${organizationId}::uuid AND c.period = ${month}::date
          AND c.category IN ('VOUCHER', 'VOUCHER_WITH_SURCHARGE')
          AND EXISTS (SELECT 1 FROM child_responsible_admins r
            WHERE r.child_id = c.child_id AND r.user_id = ${emp.userId}::uuid
              AND r.valid_from <= ${cutoff} AND (r.valid_to IS NULL OR r.valid_to > ${cutoff}))`;
      voucherChildren = Number(v[0]?.n ?? 0);
    }
    const lines = buildPieceKpiLines({
      motivation,
      kpi,
      mainServicePayments: payments,
      refunds,
      voucherChildren,
    });
    return {
      lines,
      salaryForTax: {
        mode: motivation.salaryForTaxMode,
        value: motivation.salaryForTaxValue,
      } as { mode: 'NONE' | 'FIXED' | 'PERCENT'; value: Decimal | null },
      snapshot: {
        templateVersionId: version?.id ?? null,
        mainServicePayments: payments.toFixed(2),
        refunds: refunds.toFixed(2),
        voucherChildren,
        kpiFacts: Object.fromEntries(
          KPI_CODES.map((c) => [c, { fact: kpi[c].fact.toFixed(4), state: kpi[c].state }]),
        ),
      },
    };
  }
}

function digestOf(statements: StatementPlan[], warnings: PayrollWarning[]): string {
  const payload = {
    s: statements.map((s) => ({
      e: s.employeeId,
      p: s.payType,
      t: [s.result.accrued, s.result.taxes, s.result.net].map((v) => v.toFixed(2)),
      x: [s.expectedIfAllPaid, s.actualBasis, s.difference].map((v) => v.toFixed(2)),
      l: s.result.lines.map((l) => [
        l.key,
        l.amount === null ? null : l.amount.toFixed(2),
        l.status,
        (l.items ?? []).map((i) =>
          [
            i.allocationId,
            i.substitutionId,
            i.coachId,
            i.earnedAmount.toFixed(2),
            i.deferredAmount.toFixed(2),
          ].join(':'),
        ),
      ]),
    })),
    w: warnings.map((w) => `${w.code}|${w.employeeId ?? ''}|${w.coachId ?? ''}`).sort(),
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

/** Для тестов: Σ строк. */
export const totalOf = (lines: CalcLine[]) => sum(lines.map((l) => l.amount));
