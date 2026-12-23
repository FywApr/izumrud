import { describe, expect, it } from 'vitest';
import { D } from '../../finance/domain/money.js';
import {
  computeParts,
  dueDate,
  isOverdue,
  royaltyDebt,
  royaltyStatus,
  skipReason,
  type VersionTerms,
} from './royalty-domain.js';

const terms = (over: Partial<VersionTerms>): VersionTerms => ({
  model: 'FIXED',
  fixedAmount: '100000.00',
  percent: null,
  royaltyStartDate: null,
  paymentTermDays: null,
  ...over,
});

describe('royalty domain', () => {
  it('модель NONE и отсутствие ставок — начисления нет', () => {
    expect(skipReason(terms({ model: 'NONE', fixedAmount: null }), '2026-11-01')).toBe(
      'MODEL_NONE',
    );
    expect(skipReason(terms({ fixedAmount: null }), '2026-11-01')).toBe('RATES_MISSING');
    expect(
      skipReason(terms({ model: 'PERCENT_OF_PAID_MAIN_REVENUE', fixedAmount: null }), '2026-11-01'),
    ).toBe('RATES_MISSING');
    expect(
      skipReason(terms({ model: 'FIXED_PLUS_PERCENT', percent: '5' }), '2026-11-01'),
    ).toBeNull();
  });

  it('месяц раньше даты начала не начисляется, месяц даты начала — начисляется', () => {
    const t = terms({ royaltyStartDate: '2026-11-15' });
    expect(skipReason(t, '2026-10-01')).toBe('BEFORE_START');
    expect(skipReason(t, '2026-11-01')).toBeNull();
  });

  it('части: фикс, процент и сумма, округление до тиына', () => {
    expect(computeParts(terms({}), null)).toMatchObject({ amount: '100000.00', baseAmount: null });
    const p = computeParts(
      terms({ model: 'PERCENT_OF_PAID_MAIN_REVENUE', fixedAmount: null, percent: '7.5' }),
      D('1000.05'),
    );
    expect(p).toMatchObject({ percentPart: '75.00', amount: '75.00', baseAmount: '1000.05' });
    const c = computeParts(terms({ model: 'FIXED_PLUS_PERCENT', percent: '5' }), D('200000'));
    expect(c).toMatchObject({
      fixedPart: '100000.00',
      percentPart: '10000.00',
      amount: '110000.00',
    });
  });

  it('отрицательная база даёт нулевую процентную часть', () => {
    const p = computeParts(
      terms({ model: 'PERCENT_OF_PAID_MAIN_REVENUE', fixedAmount: null, percent: '10' }),
      D('-500'),
    );
    expect(p).toMatchObject({ baseAmount: '0.00', percentPart: '0.00', amount: '0.00' });
  });

  it('срок оплаты — только если задан в версии', () => {
    expect(dueDate('2026-11-01', null)).toBeNull();
    expect(dueDate('2026-11-01', 10)).toBe('2026-12-10');
    expect(dueDate('2026-11-01', 0)).toBe('2026-11-30');
  });

  it('статус и просрочка выводятся из начислено/оплачено/срока', () => {
    const t = (total: string, paid: string) => ({ total: D(total), paid: D(paid) });
    expect(royaltyStatus(t('100', '0'))).toBe('ACCRUED');
    expect(royaltyStatus(t('100', '40'))).toBe('PARTIALLY_PAID');
    expect(royaltyStatus(t('100', '100'))).toBe('PAID');
    expect(royaltyDebt(t('100', '40')).toFixed(2)).toBe('60.00');
    expect(isOverdue(t('100', '40'), '2026-12-10', '2026-12-17')).toBe(true);
    expect(isOverdue(t('100', '100'), '2026-12-10', '2026-12-17')).toBe(false);
    expect(isOverdue(t('100', '0'), null, '2026-12-17')).toBe(false);
  });
});
