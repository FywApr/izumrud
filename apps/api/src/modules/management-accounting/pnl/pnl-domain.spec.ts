import { describe, expect, it } from 'vitest';
import { D } from '../../finance/domain/money.js';
import {
  allocateAmount,
  buildPnl,
  emptyFacts,
  subtractFigures,
  withFixationColumns,
  type FigureViewOptions,
  type IncomeFact,
  type PnlFacts,
} from './pnl-domain.js';

const B1 = '00000000-0000-0000-0000-0000000000b1';
const B2 = '00000000-0000-0000-0000-0000000000b2';
const DIR = '00000000-0000-0000-0000-0000000000d1';

const income = (over: Partial<IncomeFact>): IncomeFact => ({
  branchId: B1,
  directionId: DIR,
  charged: '0.00',
  voucher: '0.00',
  discounts: '0.00',
  recalc: '0.00',
  other: '0.00',
  writeOff: '0.00',
  debt: '0.00',
  prior: '0.00',
  ...over,
});

function facts(over: Partial<PnlFacts> = {}): PnlFacts {
  return {
    ...emptyFacts('2026-11-01', 'Орг'),
    branches: [
      { id: B1, name: 'Филиал 1', active: true },
      { id: B2, name: 'Филиал 2', active: true },
    ],
    directions: [{ id: DIR, name: 'Гимнастика' }],
    ...over,
  };
}

const FULL: FigureViewOptions = {
  branchIds: null,
  canExpenses: true,
  canFot: true,
  allocation: { method: null, enabled: false },
};

describe('ОПиУ: расчёт показателей (ТЗ 2.5.16)', () => {
  it('доход после корректировок = начислено + перерасчёты + прочие; списание, ваучер, скидки в доход не входят', () => {
    const built = buildPnl(
      facts({
        income: [
          income({
            charged: '100000.00',
            discounts: '5000.00',
            voucher: '7000.00',
            recalc: '-10000.50',
            other: '-500.25',
            writeOff: '-3000.00',
          }),
        ],
      }),
      FULL,
    );
    expect(built.totals.charged).toBe('100000.00');
    expect(built.totals.incomeAfterCorrections).toBe('89499.25');
    expect(built.totals.writeOffs).toBe('-3000.00');
    expect(built.totals.voucherFunding).toBe('7000.00');
    expect(built.totals.discounts).toBe('5000.00');
  });

  it('оплаты и возвраты — справочно, доход и результат не меняют; по направлениям не выводятся', () => {
    const built = buildPnl(
      facts({
        income: [income({ charged: '30000.00' })],
        cash: [{ branchId: B1, paid: '50000.00', refunds: '10000.00' }],
        positiveBalances: '20000.00',
      }),
      FULL,
    );
    expect(built.totals.incomeAfterCorrections).toBe('30000.00');
    expect(built.totals.paid).toBe('50000.00');
    expect(built.totals.refunds).toBe('10000.00');
    expect(built.positiveBalances).toBe('20000.00');
    const dir = built.rows.find((r) => r.level === 'DIRECTION')!;
    expect(dir.figures.paid).toBeNull();
    expect(dir.figures.refunds).toBeNull();
    // Результат: 30000 − 0 расходов (ФОТ NO_PERIOD = 0).
    expect(built.totals.financialResult).toBe('30000.00');
  });

  it('результат = доход после корректировок − (расходы филиалов + общесетевые + ФОТ)', () => {
    const built = buildPnl(
      facts({
        income: [income({ charged: '100000.00', recalc: '-10000.00' })],
        expenses: [
          { branchId: B1, isPayroll: false, amount: '20000.00' },
          { branchId: B1, isPayroll: true, amount: '5000.00' },
          { branchId: null, isPayroll: false, amount: '8000.00' },
        ],
        fot: {
          status: 'POSTED',
          periodStatus: 'APPROVED',
          accrued: '30000.00',
          employerTaxes: '2000.00',
          total: '32000.00',
          approvedAt: null,
        },
      }),
      FULL,
    );
    const b1 = built.rows.find((r) => r.level === 'BRANCH' && r.branchId === B1)!;
    expect(b1.figures.expensesTotal).toBe('25000.00');
    expect(b1.figures.financialResult).toBe('65000.00');
    expect(built.totals.expensesNetworkWide).toBe('8000.00');
    expect(built.totals.expensesFot).toBe('32000.00');
    expect(built.totals.expensesTotal).toBe('65000.00');
    expect(built.totals.financialResult).toBe('25000.00');
  });

  it('без права на расходы / ФОТ суммы не подменяются нулём: null, результат не определён', () => {
    const f = facts({ income: [income({ charged: '1000.00' })] });
    const noExp = buildPnl(f, { ...FULL, canExpenses: false });
    expect(noExp.totals.expensesRegistry).toBeNull();
    expect(noExp.totals.financialResult).toBeNull();
    const noFot = buildPnl(f, { ...FULL, canFot: false });
    expect(noFot.fot).toBeNull();
    expect(noFot.totals.expensesFot).toBeNull();
    expect(noFot.totals.financialResult).toBeNull();
  });

  it('область филиала: чужие филиалы, общесетевые расходы, ФОТ и остатки ЛС не раскрываются', () => {
    const built = buildPnl(
      facts({
        income: [income({ charged: '1000.00' }), income({ branchId: B2, charged: '9000.00' })],
        expenses: [{ branchId: null, isPayroll: false, amount: '500.00' }],
        cash: [{ branchId: null, paid: '0.00', refunds: '300.00' }],
        positiveBalances: '777.00',
        fot: {
          status: 'POSTED',
          periodStatus: 'PAID',
          accrued: '100.00',
          employerTaxes: '0.00',
          total: '100.00',
          approvedAt: null,
        },
      }),
      { ...FULL, branchIds: [B1], canFot: false },
    );
    expect(built.rows.every((r) => r.branchId === B1)).toBe(true);
    expect(built.totals.charged).toBe('1000.00');
    expect(built.totals.expensesNetworkWide).toBeNull();
    expect(built.totals.refunds).toBe('0.00');
    expect(built.fot).toBeNull();
    expect(built.positiveBalances).toBeNull();
    expect(built.totals.financialResult).toBeNull();
  });

  it('общесетевые расходы не распределяются, пока метод не задан и не включён (Q-FIN-OPIU-03)', () => {
    const f = facts({
      income: [income({ charged: '1000.00' }), income({ branchId: B2, charged: '3000.00' })],
      expenses: [{ branchId: null, isPayroll: false, amount: '100.00' }],
    });
    for (const allocation of [
      { method: null, enabled: false },
      { method: 'EQUAL' as const, enabled: false },
    ]) {
      const built = buildPnl(f, { ...FULL, allocation });
      expect(built.allocation).toEqual([]);
      expect(built.totals.expensesAllocatedNetwork).toBeNull();
      expect(
        built.rows
          .filter((r) => r.level === 'BRANCH')
          .every((r) => r.figures.expensesAllocatedNetwork === null),
      ).toBe(true);
    }
    const eq = buildPnl(f, { ...FULL, allocation: { method: 'EQUAL', enabled: true } });
    expect(eq.allocation.map((a) => a.amount)).toEqual(['50.00', '50.00']);
    const byIncome = buildPnl(f, { ...FULL, allocation: { method: 'BY_INCOME', enabled: true } });
    expect(byIncome.allocation.map((a) => a.amount)).toEqual(['25.00', '75.00']);
    // Распределение не меняет итоговые расходы.
    expect(byIncome.totals.expensesTotal).toBe(buildPnl(f, FULL).totals.expensesTotal);
  });

  it('распределение копеек: сумма долей равна исходной, детерминированно', () => {
    const r = allocateAmount(D('100.00'), [
      { id: 'a', weight: D(1) },
      { id: 'b', weight: D(1) },
      { id: 'c', weight: D(1) },
    ]);
    const parts = ['a', 'b', 'c'].map((k) => r.get(k)!.toFixed(2));
    expect(parts.reduce((s, v) => s.add(D(v)), D(0)).toFixed(2)).toBe('100.00');
    expect(parts.sort()).toEqual(['33.33', '33.33', '33.34']);
    expect(allocateAmount(D('10.00'), [{ id: 'x', weight: D(0) }]).size).toBe(0);
  });

  it('три колонки: на дату фиксации + корректировки = итого; строки без пары приводятся к нулю', () => {
    const snapshot = buildPnl(facts({ income: [income({ charged: '100.00' })] }), FULL);
    const live = buildPnl(
      facts({
        income: [
          income({ charged: '100.00', recalc: '-30.00' }),
          income({ branchId: B2, charged: '50.00' }),
        ],
      }),
      FULL,
    );
    const cols = withFixationColumns(live, snapshot);
    expect(cols.totals.atFixation.incomeAfterCorrections).toBe('100.00');
    expect(cols.totals.afterFixation.incomeAfterCorrections).toBe('20.00');
    expect(cols.totals.total.incomeAfterCorrections).toBe('120.00');
    for (const r of cols.rows) {
      const sum = D(r.fixation.atFixation.incomeAfterCorrections).add(
        D(r.fixation.afterFixation.incomeAfterCorrections),
      );
      expect(sum.toFixed(2)).toBe(D(r.fixation.total.incomeAfterCorrections).toFixed(2));
    }
    const b2 = cols.rows.find((r) => r.key === `B:${B2}`)!;
    expect(b2.fixation.atFixation.charged).toBe('0.00');
    expect(b2.fixation.afterFixation.charged).toBe('50.00');
  });

  it('разность наборов: null, если сторона не определена', () => {
    const a = buildPnl(facts(), FULL).totals;
    const b = { ...a, expensesFot: null };
    expect(subtractFigures(a, b).expensesFot).toBeNull();
    expect(subtractFigures(a, a).charged).toBe('0.00');
  });
});
