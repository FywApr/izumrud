import { KPI_CODES, type KpiCode } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { D, Decimal, ZERO, sum } from '../../finance/domain/money.js';
import {
  assembleStatement,
  buildCoachLines,
  buildFixedLines,
  buildOneOffLine,
  buildPieceKpiLines,
  buildSubstitutionLine,
  buildTaxLines,
  computeBasisItem,
  computeExpectedSummary,
  computeStudentDebt,
  limitReversals,
  type BasisInput,
  type CalcLine,
  type RateInfo,
  type StatementInput,
} from './calculation.js';
import { attribute, type AttributionCharge } from './attribution.js';
import { mergeMotivation, type TemplateVersionParams } from './motivation.js';

const M = '2027-03-01';
const pct = (p: string, source: RateInfo['source'] = 'PERSONAL'): RateInfo => ({
  mode: 'PERCENT',
  percent: new Decimal(p),
  amount: null,
  source,
});
const base = (over: Partial<BasisInput> = {}): BasisInput => ({
  allocationId: 'a1',
  coachId: 'c1',
  chargeId: 'ch1',
  childId: 'k1',
  block: 'MAIN_GROUPS',
  chargePeriod: M,
  attributed: D('10000'),
  prior: ZERO,
  rate: pct('30'),
  ...over,
});
const charge = (over: Partial<AttributionCharge> = {}): AttributionCharge => ({
  id: 'ch1',
  childId: 'k1',
  serviceId: 's1',
  period: M,
  category: 'GROUP',
  amount: D('30000'),
  adjustments: [],
  createdAt: new Date('2027-03-01T00:00:00Z'),
  isTrial: false,
  trialCoachId: null,
  conditionGroupId: 'g1',
  conditionCoachId: 'c1',
  serviceCoachId: null,
  groupHistory: [],
  calculation: { mode: 'FULL', from: '2027-03-01', to: '2027-03-31', weekdays: [1, 3, 5] },
  ...over,
});
const alloc = (id: string, amount: string, over = {}) => ({
  id,
  chargeId: 'ch1',
  amount: D(amount),
  source: 'PAYMENT' as const,
  createdAt: new Date('2027-03-05T00:00:00Z'),
  revokedAt: null,
  ...over,
});
const CUT = new Date('2027-03-31T12:00:00Z');

describe('computeBasisItem (дельта-метод, Decimal)', () => {
  it('процент от атрибутированной оплаты с округлением до тиына', () => {
    const o = computeBasisItem(base({ attributed: D('333.33'), rate: pct('33.3333') }))!;
    expect(o.status).toBe('OK');
    expect(o.earnedTotal.toFixed(2)).toBe('111.11');
    expect(o.earnedAmount.toFixed(2)).toBe('111.11');
  });

  it('частичная оплата: в базу входит только распределённая часть (через attribute)', () => {
    const r = attribute({ charges: [charge()], allocations: [alloc('a1', '12000')], cutoff: CUT });
    const l = r.lines[0]!;
    expect(l.amount.toFixed(2)).toBe('12000.00');
    const out = computeBasisItem(
      base({ attributed: l.amount, coachId: l.coachId, rate: pct('25') }),
    )!;
    expect(out.earnedAmount.toFixed(2)).toBe('3000.00');
    const sum = computeExpectedSummary(M, [
      { chargePeriod: M, expected: D('30000'), paid: D('12000'), rate: pct('25') },
    ]);
    expect(sum.expectedIfAllPaid.toFixed(2)).toBe('7500.00');
    expect(sum.actualBasis.toFixed(2)).toBe('12000.00');
    expect(sum.difference.toFixed(2)).toBe('4500.00');
  });

  it('переплата и остаток лицевого счёта (BALANCE) учитываются в момент распределения', () => {
    const r = attribute({
      charges: [charge()],
      allocations: [alloc('a1', '20000'), alloc('a2', '10000', { source: 'BALANCE' })],
      cutoff: CUT,
    });
    expect(r.totals.attributed.toFixed(2)).toBe('30000.00');
    expect(r.totals.attributedFromBalance.toFixed(2)).toBe('10000.00');
  });

  it('перевод внутри месяца и смена тренера делят базу между тренерами', () => {
    const transfer = charge({
      calculation: {
        mode: 'TRANSFER',
        segments: [
          { coachId: 'c1', amount: '10000' },
          { coachId: 'c2', amount: '20000' },
        ],
      },
    });
    const r = attribute({ charges: [transfer], allocations: [alloc('a1', '30000')], cutoff: CUT });
    const byCoach = Object.fromEntries(r.lines.map((l) => [l.coachId, l.amount.toFixed(2)]));
    expect(byCoach).toEqual({ c1: '10000.00', c2: '20000.00' });
    const change = charge({
      groupHistory: [
        { coachId: 'c1', from: '2027-01-01', to: '2027-03-15' },
        { coachId: 'c2', from: '2027-03-16', to: null },
      ],
    });
    const r2 = attribute({ charges: [change], allocations: [alloc('a1', '30000')], cutoff: CUT });
    expect(r2.lines.map((l) => l.coachId).sort()).toEqual(['c1', 'c2']);
    expect(r2.totals.attributed.toFixed(2)).toBe('30000.00');
  });

  it('историческая ставка и смена ставки внутри истории: ставка версии месяца начисления', () => {
    const feb = computeBasisItem(base({ chargePeriod: '2027-02-01', rate: pct('20') }))!;
    const mar = computeBasisItem(base({ allocationId: 'a2', rate: pct('35') }))!;
    expect(feb.earnedAmount.toFixed(2)).toBe('2000.00');
    expect(mar.earnedAmount.toFixed(2)).toBe('3500.00');
  });

  it('повторный расчёт идемпотентен: уже учтённое не начисляется второй раз', () => {
    const first = computeBasisItem(base())!;
    expect(first.earnedAmount.toFixed(2)).toBe('3000.00');
    const again = computeBasisItem(base({ prior: first.earnedAmount }));
    expect(again).toBeNull();
  });

  it('поздняя оплата после утверждённого периода: платится только добавка', () => {
    const late = computeBasisItem(
      base({ chargePeriod: '2027-02-01', attributed: D('15000'), prior: D('3000') }),
    )!;
    expect(late.earnedTotal.toFixed(2)).toBe('4500.00');
    expect(late.earnedAmount.toFixed(2)).toBe('1500.00');
    expect(late.deferredAmount.toFixed(2)).toBe('0.00');
  });

  it('З1: отзыв распределения после утверждения — удержание в месяце проведения, не повторяется', () => {
    const rev = computeBasisItem(
      base({ chargePeriod: '2027-02-01', attributed: ZERO, prior: D('3000') }),
    )!;
    expect(rev.status).toBe('OK');
    expect(rev.earnedAmount.toFixed(2)).toBe('-3000.00');
    expect(rev.deferredAmount.toFixed(2)).toBe('0.00');
    const lines = buildCoachLines(M, [rev]);
    expect(lines[0]!.amount!.toFixed(2)).toBe('-3000.00');
    expect(lines[0]!.block).toBe('PRIOR_PERIOD');
    expect(lines[0]!.key).toContain('DEDUCTION');
    // В следующем периоде «учтённое» = −3000 + 3000 = 0 → ничего.
    expect(computeBasisItem(base({ attributed: ZERO, prior: ZERO }))).toBeNull();
  });

  it('З1: итог базы тренера не ниже 0 — неприменённое удержание переносится (Q-FB17-18)', () => {
    const plus = computeBasisItem(base({ attributed: D('10000'), prior: ZERO }))!; // +3000
    const minusA = computeBasisItem(
      base({ allocationId: 'a2', chargePeriod: '2027-02-01', attributed: ZERO, prior: D('2000') }),
    )!; // -2000
    const minusB = computeBasisItem(
      base({ allocationId: 'a3', chargePeriod: '2027-02-01', attributed: ZERO, prior: D('4000') }),
    )!; // -4000
    const r = limitReversals([plus, minusA, minusB]);
    expect(sum(r.outs.map((o) => o.earnedAmount)).toFixed(2)).toBe('0.00');
    expect(r.carried.toFixed(2)).toBe('3000.00');
    const alone = limitReversals([minusA]);
    expect(alone.outs).toHaveLength(0);
    expect(alone.carried.toFixed(2)).toBe('2000.00');
    const ok = limitReversals([plus, minusA]);
    expect(sum(ok.outs.map((o) => o.earnedAmount)).toFixed(2)).toBe('1000.00');
    expect(ok.carried.toFixed(2)).toBe('0.00');
  });

  it('ставка не задана → строка без суммы (null), статус RATE_MISSING', () => {
    const o = computeBasisItem(base({ rate: null }))!;
    expect(o.status).toBe('RATE_MISSING');
    const lines = buildCoachLines(M, [o]);
    expect(lines[0]!.amount).toBeNull();
    expect(lines[0]!.status).toBe('RATE_MISSING');
    const st = assembleStatement(stmt({ payType: 'PERCENT_OF_PAYMENTS', payLines: lines }));
    expect(st.unresolvedCount).toBe(1);
    expect(st.accrued.toFixed(2)).toBe('0.00');
  });

  it('фиксированная ставка тренера на базу оплат не поддержана', () => {
    const o = computeBasisItem(
      base({ rate: { mode: 'FIXED_AMOUNT', percent: null, amount: D('500'), source: 'PERSONAL' } }),
    )!;
    expect(o.status).toBe('RATE_MODE_UNSUPPORTED');
  });

  it('категория тарифа без вида занятия блокирует (SINGLE)', () => {
    expect(computeBasisItem(base({ block: null }))!.status).toBe('RATE_MISSING');
  });
});

function stmt(over: Partial<StatementInput> = {}): StatementInput {
  return {
    month: M,
    employeeId: 'e1',
    payType: 'FIXED',
    payLines: [],
    substitutionLines: [],
    oneOffs: [],
    adjustments: [],
    taxRules: [],
    salaryForTax: { mode: 'NONE', value: null },
    ...over,
  };
}

describe('замены (Q-HR-04, Q-PAY-04)', () => {
  const input = {
    substitutionId: 'sub1',
    lessonId: 'l1',
    lessonDate: '2027-03-10',
    counterpartCoachId: 'c2',
    coachId: 'c1',
  };
  it('без ставки SUBSTITUTION — сумма 0, «правило не утверждено»', () => {
    const l = buildSubstitutionLine(M, { ...input, role: 'EARNED', rate: null }, null);
    expect(l.amount!.toFixed(2)).toBe('0.00');
    expect(l.status).toBe('RULE_NOT_APPROVED');
  });
  it('со ставкой SUBSTITUTION (сумма за занятие) — начисляется замещающему; заменяемому всегда 0, без двойного счёта', () => {
    const rate: RateInfo = {
      mode: 'FIXED_AMOUNT',
      percent: null,
      amount: D('2500'),
      source: 'PERSONAL',
    };
    const earned = buildSubstitutionLine(M, { ...input, role: 'EARNED', rate }, D('2500'));
    const lost = buildSubstitutionLine(
      M,
      { ...input, role: 'LOST', rate: null, coachId: 'c2' },
      D('2500'),
    );
    expect(earned.amount!.toFixed(2)).toBe('2500.00');
    expect(earned.status).toBe('OK');
    expect(lost.amount!.toFixed(2)).toBe('0.00');
    expect(lost.status).toBe('RULE_NOT_APPROVED');
    expect(lost.basis?.referenceAmount).toBe('2500.00');
    expect(earned.items![0]!.substitutionId).toBe('sub1');
  });
});

describe('фиксированная оплата, разовые, налоги, корректировки', () => {
  it('оклад + премия − удержание; налог без утверждённого правила не считается', () => {
    const bonus = buildOneOffLine({
      id: 'o1',
      kind: 'BONUS',
      amount: D('5000.50'),
      reason: 'премия',
      itemTypeName: null,
      approved: true,
    });
    const ded = buildOneOffLine({
      id: 'o2',
      kind: 'DEDUCTION',
      amount: D('1000'),
      reason: 'штраф',
      itemTypeName: null,
      approved: true,
    });
    const r = assembleStatement(
      stmt({
        payLines: buildFixedLines(D('100000')),
        oneOffs: [bonus, ded],
        taxRules: [
          {
            ruleId: 'r1',
            name: 'ИПН',
            versionId: 'v1',
            approved: false,
            baseRef: 'TOTAL_ACCRUED',
            valueMode: 'PERCENT',
            amount: null,
            percent: D('10'),
            payer: 'EMPLOYEE',
          },
        ],
      }),
    );
    expect(r.accrued.toFixed(2)).toBe('104000.50');
    expect(r.taxes.toFixed(2)).toBe('0.00');
    expect(r.net.toFixed(2)).toBe('104000.50');
    const tax = r.lines.find((l) => l.block === 'TAX')!;
    expect(tax.status).toBe('RULE_NOT_APPROVED');
  });

  it('утверждённый налог от общей суммы; отчисление работодателя не вычитается', () => {
    const lines = buildTaxLines(
      [
        {
          ruleId: 'a',
          name: 'ИПН',
          versionId: 'v',
          approved: true,
          baseRef: 'TOTAL_ACCRUED',
          valueMode: 'PERCENT',
          amount: null,
          percent: D('10'),
          payer: 'EMPLOYEE',
        },
        {
          ruleId: 'b',
          name: 'СО',
          versionId: 'v2',
          approved: true,
          baseRef: 'SALARY',
          valueMode: 'PERCENT',
          amount: null,
          percent: D('3.5'),
          payer: 'EMPLOYER',
        },
      ],
      {
        salary: D('100000'),
        totalAccrued: D('120000'),
        salaryForTax: { mode: 'NONE', value: null },
      },
    );
    expect(lines.find((l) => l.key === 'TAX:EMPLOYEE:a')!.amount!.toFixed(2)).toBe('12000.00');
    expect(lines.find((l) => l.key === 'TAX:EMPLOYER:b')!.amount!.toFixed(2)).toBe('3500.00');
    const st = assembleStatement(
      stmt({
        payLines: buildFixedLines(D('120000')),
        taxRules: [
          {
            ruleId: 'a',
            name: 'ИПН',
            versionId: 'v',
            approved: true,
            baseRef: 'TOTAL_ACCRUED',
            valueMode: 'PERCENT',
            amount: null,
            percent: D('10'),
            payer: 'EMPLOYEE',
          },
          {
            ruleId: 'b',
            name: 'СО',
            versionId: 'v2',
            approved: true,
            baseRef: 'SALARY',
            valueMode: 'PERCENT',
            amount: null,
            percent: D('3.5'),
            payer: 'EMPLOYER',
          },
        ],
      }),
    );
    expect(st.taxes.toFixed(2)).toBe('12000.00');
    expect(st.net.toFixed(2)).toBe('108000.00');
  });

  it('«оклад к вычету» не задан → налог 0 со статусом NO_DATA', () => {
    const [l] = buildTaxLines(
      [
        {
          ruleId: 'a',
          name: 'ИПН',
          versionId: 'v',
          approved: true,
          baseRef: 'SALARY_FOR_TAX',
          valueMode: 'PERCENT',
          amount: null,
          percent: D('10'),
          payer: 'EMPLOYEE',
        },
      ],
      { salary: D('1'), totalAccrued: D('1'), salaryForTax: { mode: 'NONE', value: null } },
    );
    expect(l!.amount!.toFixed(2)).toBe('0.00');
    expect(l!.status).toBe('NO_DATA');
  });

  it('оклад не задан → SALARY_MISSING блокирует', () => {
    const r = assembleStatement(stmt({ payLines: buildFixedLines(null) }));
    expect(r.unresolvedCount).toBe(1);
  });

  it('нет условий оплаты → NO_PAY_TERMS блокирует', () => {
    const r = assembleStatement(stmt({ payType: null }));
    expect(r.unresolvedCount).toBe(1);
  });

  it('корректировка закрывает строку RATE_MISSING и добавляет строку CORRECTION', () => {
    const miss = buildCoachLines(M, [computeBasisItem(base({ rate: null }))!]);
    const key = miss[0]!.key;
    const r = assembleStatement(
      stmt({
        payType: 'PERCENT_OF_PAYMENTS',
        payLines: miss,
        adjustments: [
          {
            id: 'adj1',
            lineKey: key,
            sourceMonth: M,
            targetMonth: M,
            oldValue: ZERO,
            newValue: D('3000'),
            delta: D('3000'),
            reason: 'ставка согласована вручную',
          },
        ],
      }),
    );
    expect(r.unresolvedCount).toBe(0);
    expect(r.accrued.toFixed(2)).toBe('3000.00');
    expect(r.lines.find((l) => l.key === key)!.status).toBe('CORRECTED');
  });

  it('корректировка устаревшей/исчезнувшей строки блокирует утверждение', () => {
    const orphan = assembleStatement(
      stmt({
        payLines: buildFixedLines(D('1000')),
        adjustments: [
          {
            id: 'adj',
            lineKey: 'BASE:MAIN_GROUPS',
            sourceMonth: M,
            targetMonth: M,
            oldValue: ZERO,
            newValue: D('5'),
            delta: D('5'),
            reason: 'x',
          },
        ],
      }),
    );
    expect(orphan.warnings[0]!.code).toBe('CORRECTION_ORPHAN');
    const stale = assembleStatement(
      stmt({
        payLines: buildFixedLines(D('1000')),
        adjustments: [
          {
            id: 'adj',
            lineKey: 'SALARY',
            sourceMonth: M,
            targetMonth: M,
            oldValue: D('900'),
            newValue: D('950'),
            delta: D('50'),
            reason: 'x',
          },
        ],
      }),
    );
    expect(stale.warnings[0]!.code).toBe('CORRECTION_STALE');
    expect(stale.unresolvedCount).toBe(1);
  });

  it('корректировка из прошлого периода не сверяется с текущей строкой', () => {
    const r = assembleStatement(
      stmt({
        payLines: buildFixedLines(D('1000')),
        adjustments: [
          {
            id: 'adj',
            lineKey: 'SALARY',
            sourceMonth: '2027-02-01',
            targetMonth: M,
            oldValue: D('900'),
            newValue: D('950'),
            delta: D('50'),
            reason: 'x',
          },
        ],
      }),
    );
    expect(r.warnings).toHaveLength(0);
    expect(r.accrued.toFixed(2)).toBe('1050.00');
  });
});

describe('сдельная (KPI)', () => {
  const kpiParams = (over: Partial<Record<KpiCode, object>> = {}) =>
    Object.fromEntries(
      KPI_CODES.map((c) => [
        c,
        { enabled: false, plan: ZERO, weightPercent: ZERO, fund: ZERO, ...(over[c] ?? {}) },
      ]),
    ) as TemplateVersionParams['kpi'];
  const template = (kpi: TemplateVersionParams['kpi'], extra = {}): TemplateVersionParams => ({
    baseSalary: D('150000'),
    plannedWorkHours: null,
    percentBonusRate: ZERO,
    voucherChildBonus: ZERO,
    salaryForTaxMode: 'NONE',
    salaryForTaxValue: null,
    kpi,
    ...extra,
  });
  const facts = (
    over: Partial<
      Record<KpiCode, { fact: string; state: 'OK' | 'NO_DATA' | 'METHOD_NOT_APPROVED' }>
    > = {},
  ) =>
    Object.fromEntries(
      KPI_CODES.map((c) => [
        c,
        over[c]
          ? { fact: D(over[c]!.fact), state: over[c]!.state }
          : { fact: ZERO, state: 'METHOD_NOT_APPROVED' },
      ]),
    ) as Parameters<typeof buildPieceKpiLines>[0]['kpi'];

  it('KPI = фонд × вес × min(факт/план, 1); недостижение пропорционально; не утверждённые KPI — 0 со статусом', () => {
    const cfg = mergeMotivation(
      template(
        kpiParams({
          RETENTION: { enabled: true, plan: D('95'), weightPercent: D('50'), fund: D('50000') },
          RENEWAL: { enabled: true, plan: D('80'), weightPercent: D('30'), fund: D('50000') },
          TASKS: { enabled: true, plan: D('10'), weightPercent: D('20'), fund: D('50000') },
        }),
      ),
    );
    const lines = buildPieceKpiLines({
      motivation: cfg,
      kpi: facts({
        RETENTION: { fact: '97', state: 'OK' },
        RENEWAL: { fact: '40', state: 'OK' },
      }),
      mainServicePayments: ZERO,
      refunds: ZERO,
      voucherChildren: 0,
    });
    const by = Object.fromEntries(lines.map((l) => [l.key, l]));
    expect(by.SALARY!.amount!.toFixed(2)).toBe('150000.00');
    expect(by['KPI:RETENTION']!.amount!.toFixed(2)).toBe('25000.00');
    expect(by['KPI:RENEWAL']!.amount!.toFixed(2)).toBe('7500.00');
    expect(by['KPI:TASKS']!.status).toBe('METHOD_NOT_APPROVED');
    expect(by['KPI:TASKS']!.amount!.toFixed(2)).toBe('0.00');
  });

  it('процентная премия: ставка × (оплаты − возвраты); бонус за ваучерных детей только при заданном параметре', () => {
    const cfg = mergeMotivation(
      template(kpiParams(), { percentBonusRate: D('2.5'), voucherChildBonus: D('1000') }),
    );
    const lines = buildPieceKpiLines({
      motivation: cfg,
      kpi: facts(),
      mainServicePayments: D('1000000'),
      refunds: D('100000'),
      voucherChildren: 3,
    });
    expect(lines.find((l) => l.key === 'PERCENT_BONUS')!.amount!.toFixed(2)).toBe('22500.00');
    expect(lines.find((l) => l.key === 'VOUCHER_BONUS')!.amount!.toFixed(2)).toBe('3000.00');
    const none = buildPieceKpiLines({
      motivation: mergeMotivation(template(kpiParams())),
      kpi: facts(),
      mainServicePayments: D('1000000'),
      refunds: ZERO,
      voucherChildren: 3,
    });
    expect(none.map((l) => l.key)).toEqual(['SALARY']);
  });
});

describe('структура ведомости', () => {
  it('итоги: начислено → налоги → к выплате; сумма строк без float-ошибок', () => {
    const lines: CalcLine[] = [0.1, 0.2].map((v, i) => ({
      key: `X${i}`,
      block: 'EXTRA_PAY',
      label: 'x',
      amount: D(v.toString()),
      status: 'OK',
    }));
    const r = assembleStatement(stmt({ payLines: lines }));
    expect(r.accrued.toFixed(2)).toBe('0.30');
  });
});

describe('computeStudentDebt (долг учеников, ТЗ 2.3.16)', () => {
  const row = (chargePeriod: string, expected: string, paid: string) => ({
    chargePeriod,
    expected: D(expected),
    paid: D(paid),
    rate: null,
  });
  it('Σ неоплаченных долей тренера по начислениям месяца, переплата не гасит долг', () => {
    expect(
      computeStudentDebt(M, [
        row(M, '30000', '10000'),
        row(M, '15000.50', '0'),
        row(M, '1000', '1500'),
        row('2027-02-01', '9999', '0'),
      ]).toFixed(2),
    ).toBe('35000.50');
  });
  it('нет начислений — 0', () => {
    expect(computeStudentDebt(M, []).toFixed(2)).toBe('0.00');
  });
});
