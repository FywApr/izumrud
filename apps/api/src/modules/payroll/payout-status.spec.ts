import { describe, expect, it } from 'vitest';
import { derivePayout } from './payout-status.js';
import { safeCell } from './reports.service.js';

describe('derivePayout (ТЗ 2.3.16)', () => {
  it('нет выплат → «К выплате», остаток = сумма', () => {
    expect(derivePayout('100.00', '0')).toEqual({
      status: 'TO_PAY',
      paid: '0.00',
      remaining: '100.00',
    });
  });
  it('частичная выплата → «В обработке»', () => {
    expect(derivePayout('100.00', '40.10')).toEqual({
      status: 'IN_PROGRESS',
      paid: '40.10',
      remaining: '59.90',
    });
  });
  it('полная выплата → «Выплачено», остаток 0', () => {
    expect(derivePayout('100.00', '100.00')).toMatchObject({ status: 'PAID', remaining: '0.00' });
  });
  it('выплаты отменены (Σ = 0) → снова «К выплате»', () => {
    expect(derivePayout('100.00', '0.00').status).toBe('TO_PAY');
  });
  it('«К выплате» ≤ 0 → выплата не требуется', () => {
    expect(derivePayout('0.00', '0').status).toBe('NOT_REQUIRED');
    expect(derivePayout('-5.00', '0')).toMatchObject({
      status: 'NOT_REQUIRED',
      remaining: '0.00',
    });
  });
  it('десятичная точность без float', () => {
    expect(derivePayout('0.30', '0.10').remaining).toBe('0.20');
  });
});

describe('safeCell (защита от формул Excel)', () => {
  it('экранирует = + - @', () => {
    expect(safeCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(safeCell('+7')).toBe("'+7");
    expect(safeCell('-1')).toBe("'-1");
    expect(safeCell('@x')).toBe("'@x");
  });
  it('обычный текст и null', () => {
    expect(safeCell('Иванов')).toBe('Иванов');
    expect(safeCell(null)).toBe('');
  });
});
