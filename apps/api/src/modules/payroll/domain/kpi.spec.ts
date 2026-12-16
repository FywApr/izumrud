import { KPI_CODES, type KpiCode } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { D } from '../../finance/domain/money.js';
import {
  KpiCalculationError,
  computeKpiBonuses,
  computeKpiComponent,
  validateKpiWeights,
} from './kpi.js';
import { mergeMotivation, previewMotivation, type TemplateVersionParams } from './motivation.js';

const base = { kpi: 'RETENTION' as KpiCode, enabled: true };

describe('computeKpiComponent: премия = фонд × вес × min(факт/план, 1) (ТЗ 2.3.13)', () => {
  it('полное выполнение: фонд × вес', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '100',
      fact: '100',
      weightPercent: '40',
      fund: '100000',
    });
    expect(c.status).toBe('INCLUDED');
    expect(c.bonus.toFixed(2)).toBe('40000.00');
    expect(c.achievement?.toFixed()).toBe('1');
  });

  it('частичное выполнение пропорционально', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '80',
      fact: '60',
      weightPercent: '25',
      fund: '10000',
    });
    expect(c.achievement?.toFixed()).toBe('0.75');
    expect(c.bonus.toFixed(2)).toBe('1875.00'); // 10000 × 0.25 × 0.75
  });

  it('перевыполнение ограничено единицей', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '50',
      fact: '500',
      weightPercent: '20',
      fund: '1000',
    });
    expect(c.achievement?.toFixed()).toBe('1');
    expect(c.bonus.toFixed(2)).toBe('200.00');
  });

  it('нулевой факт при ненулевом плане — премия 0, показатель участвует', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '10',
      fact: '0',
      weightPercent: '50',
      fund: '1000',
    });
    expect(c.status).toBe('INCLUDED');
    expect(c.bonus.toFixed(2)).toBe('0.00');
  });

  it('нулевой план — показатель не участвует (без деления на ноль)', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '0',
      fact: '7',
      weightPercent: '50',
      fund: '1000',
    });
    expect(c.status).toBe('EXCLUDED_ZERO_PLAN');
    expect(c.achievement).toBeNull();
    expect(c.bonus.toFixed(2)).toBe('0.00');
  });

  it('выключенный KPI не участвует даже при выполнении плана', () => {
    const c = computeKpiComponent({
      ...base,
      enabled: false,
      plan: '10',
      fact: '10',
      weightPercent: '50',
      fund: '1000',
    });
    expect(c.status).toBe('EXCLUDED_DISABLED');
    expect(c.bonus.toFixed(2)).toBe('0.00');
  });

  it('округление ROUND_HALF_UP до 2 знаков на уровне компонента (как round2 финансов)', () => {
    // 100.05 × 0.5 × 1 = 50.025 -> 50.03 (половина вверх)
    const up = computeKpiComponent({
      ...base,
      plan: '1',
      fact: '1',
      weightPercent: '50',
      fund: '100.05',
    });
    expect(up.bonus.toFixed(2)).toBe('50.03');
    // 1000 × 0.3333 × (1/3) = 111.09999... -> 111.10; промежуточные значения не округляются
    const third = computeKpiComponent({
      ...base,
      plan: '3',
      fact: '1',
      weightPercent: '33.33',
      fund: '1000',
    });
    expect(third.bonus.toFixed(2)).toBe('111.10');
    // 0.005 -> 0.01, 0.004999 -> 0.00
    expect(
      computeKpiComponent({
        ...base,
        plan: '1',
        fact: '1',
        weightPercent: '50',
        fund: '0.01',
      }).bonus.toFixed(2),
    ).toBe('0.01');
    expect(
      computeKpiComponent({
        ...base,
        plan: '1',
        fact: '1',
        weightPercent: '49.99',
        fund: '0.01',
      }).bonus.toFixed(2),
    ).toBe('0.00');
  });

  it('десятичные дроби без ошибок float', () => {
    const c = computeKpiComponent({
      ...base,
      plan: '0.3',
      fact: '0.1',
      weightPercent: '100',
      fund: '0.3',
    });
    // 0.3 × 1 × (0.1/0.3) = 0.1 точно
    expect(c.bonus.toFixed(2)).toBe('0.10');
  });

  it('отрицательные и некорректные значения отвергаются', () => {
    expect(() =>
      computeKpiComponent({ ...base, plan: '-1', fact: '1', weightPercent: '50', fund: '1' }),
    ).toThrow(KpiCalculationError);
    expect(() =>
      computeKpiComponent({ ...base, plan: '1', fact: '-1', weightPercent: '50', fund: '1' }),
    ).toThrow(KpiCalculationError);
    expect(() =>
      computeKpiComponent({ ...base, plan: '1', fact: '1', weightPercent: '101', fund: '1' }),
    ).toThrow(KpiCalculationError);
    expect(() =>
      computeKpiComponent({ ...base, plan: '1', fact: '1', weightPercent: '50', fund: '-5' }),
    ).toThrow(KpiCalculationError);
  });
});

describe('computeKpiBonuses', () => {
  it('сумма округлённых компонентов', () => {
    const { components, total } = computeKpiBonuses([
      {
        kpi: 'RETENTION',
        enabled: true,
        plan: '10',
        fact: '5',
        weightPercent: '50',
        fund: '1000.01',
      }, // 250.0025 -> 250.00
      {
        kpi: 'RENEWAL',
        enabled: true,
        plan: '10',
        fact: '10',
        weightPercent: '50',
        fund: '1000.01',
      }, // 500.005 -> 500.01
    ]);
    expect(components.map((c) => c.bonus.toFixed(2))).toEqual(['250.00', '500.01']);
    expect(total.toFixed(2)).toBe('750.01');
  });

  it('повторный KPI запрещён', () => {
    expect(() =>
      computeKpiBonuses([
        { kpi: 'TASKS', enabled: true, plan: '1', fact: '1', weightPercent: '50', fund: '1' },
        { kpi: 'TASKS', enabled: true, plan: '1', fact: '1', weightPercent: '50', fund: '1' },
      ]),
    ).toThrow(KpiCalculationError);
  });
});

describe('validateKpiWeights: Σ весов включённых = 100 %', () => {
  it('ни один не включён — допустимо (переменные части выключены по умолчанию)', () => {
    expect(
      validateKpiWeights(KPI_CODES.map(() => ({ enabled: false, weightPercent: '0' }))),
    ).toBeNull();
    expect(validateKpiWeights([{ enabled: false, weightPercent: '70' }])).toBeNull();
  });
  it('включённые дают ровно 100', () => {
    expect(
      validateKpiWeights([
        { enabled: true, weightPercent: '60' },
        { enabled: true, weightPercent: '40' },
        { enabled: false, weightPercent: '99' },
      ]),
    ).toBeNull();
    expect(
      validateKpiWeights([
        { enabled: true, weightPercent: '33.33' },
        { enabled: true, weightPercent: '33.33' },
        { enabled: true, weightPercent: '33.34' },
      ]),
    ).toBeNull();
  });
  it('не 100 — ошибка', () => {
    expect(
      validateKpiWeights([
        { enabled: true, weightPercent: '60' },
        { enabled: true, weightPercent: '39.99' },
      ]),
    ).toMatch(/100/);
    expect(
      validateKpiWeights([
        { enabled: true, weightPercent: '60' },
        { enabled: true, weightPercent: '41' },
      ]),
    ).toMatch(/100/);
    expect(validateKpiWeights([{ enabled: true, weightPercent: '0' }])).toMatch(/100/);
  });
});

function template(over: Partial<TemplateVersionParams> = {}): TemplateVersionParams {
  const kpi = Object.fromEntries(
    KPI_CODES.map((k) => [k, { enabled: false, plan: D(0), weightPercent: D(0), fund: D(0) }]),
  ) as TemplateVersionParams['kpi'];
  return {
    baseSalary: D(0),
    plannedWorkHours: null,
    percentBonusRate: D(0),
    voucherChildBonus: D(0),
    salaryForTaxMode: 'NONE',
    salaryForTaxValue: null,
    kpi,
    ...over,
  };
}

describe('previewMotivation (ТЗ 2.3.15)', () => {
  const facts = { kpiFacts: {}, mainServicePayments: D(0), refunds: D(0), voucherChildren: 0 };

  it('по умолчанию переменные выплаты = 0: только оклад', () => {
    const r = previewMotivation(mergeMotivation(template({ baseSalary: D('150000') })), facts);
    expect(r.salary.toFixed(2)).toBe('150000.00');
    expect(r.kpiBonusTotal.toFixed(2)).toBe('0.00');
    expect(r.percentBonus.bonus.toFixed(2)).toBe('0.00');
    expect(r.voucherBonus.bonus.toFixed(2)).toBe('0.00');
    expect(r.subtotal.toFixed(2)).toBe('150000.00');
    expect(r.kpi).toHaveLength(5);
    expect(r.kpi.every((c) => c.status === 'EXCLUDED_DISABLED')).toBe(true);
  });

  it('все составляющие: оклад + KPI + процентная премия + ваучерный бонус', () => {
    const t = template({
      baseSalary: D('100000'),
      percentBonusRate: D('2.5'),
      voucherChildBonus: D('1000'),
    });
    t.kpi.RETENTION = { enabled: true, plan: D('95'), weightPercent: D('60'), fund: D('50000') };
    t.kpi.TIMELY_PAYMENT = {
      enabled: true,
      plan: D('100'),
      weightPercent: D('40'),
      fund: D('50000'),
    };
    const r = previewMotivation(mergeMotivation(t), {
      kpiFacts: { RETENTION: D('90'), TIMELY_PAYMENT: D('100') },
      mainServicePayments: D('2000000'),
      refunds: D('200000.50'),
      voucherChildren: 3,
    });
    // RETENTION: 50000 × 0.6 × (90/95) = 28421.0526… -> 28421.05; TIMELY: 50000 × 0.4 × 1 = 20000
    expect(r.kpi.find((c) => c.kpi === 'RETENTION')?.bonus.toFixed(2)).toBe('28421.05');
    expect(r.kpiBonusTotal.toFixed(2)).toBe('48421.05');
    // (2000000 − 200000.50) × 2.5 % = 44999.9875 -> 44999.99
    expect(r.percentBonus.base.toFixed(2)).toBe('1799999.50');
    expect(r.percentBonus.bonus.toFixed(2)).toBe('44999.99');
    expect(r.voucherBonus.bonus.toFixed(2)).toBe('3000.00');
    expect(r.subtotal.toFixed(2)).toBe((100000 + 48421.05 + 44999.99 + 3000).toFixed(2));
  });

  it('индивидуальные переопределения и месячный план приоритетнее шаблона', () => {
    const t = template({ baseSalary: D('100000') });
    t.kpi.TASKS = { enabled: true, plan: D('10'), weightPercent: D('100'), fund: D('10000') };
    const merged = mergeMotivation(
      t,
      { baseSalary: D('120000'), kpi: { TASKS: { fund: D('20000') } } },
      { TASKS: D('20') },
    );
    expect(merged.baseSalary.toFixed(2)).toBe('120000.00');
    expect(merged.kpi.TASKS.fund.toFixed(2)).toBe('20000.00');
    expect(merged.kpi.TASKS.plan.toFixed()).toBe('20');
    const r = previewMotivation(merged, { ...facts, kpiFacts: { TASKS: D('10') } });
    expect(r.kpiBonusTotal.toFixed(2)).toBe('10000.00'); // 20000 × 1 × 0.5
  });

  it('нулевой план: KPI исключён, остальные считаются без перераспределения весов', () => {
    const t = template();
    t.kpi.RETENTION = { enabled: true, plan: D('0'), weightPercent: D('50'), fund: D('1000') };
    t.kpi.RENEWAL = { enabled: true, plan: D('10'), weightPercent: D('50'), fund: D('1000') };
    const r = previewMotivation(mergeMotivation(t), {
      ...facts,
      kpiFacts: { RETENTION: D('5'), RENEWAL: D('10') },
    });
    expect(r.kpi.find((c) => c.kpi === 'RETENTION')?.status).toBe('EXCLUDED_ZERO_PLAN');
    expect(r.kpiBonusTotal.toFixed(2)).toBe('500.00');
  });
});
