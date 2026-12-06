import { describe, expect, it } from 'vitest';
import { isValidFutureMonthStart, nextMonthStart } from './price-date';

describe('price-date', () => {
  it('по умолчанию — 1-е число следующего месяца', () => {
    expect(nextMonthStart('2026-12-05')).toBe('2027-01-01');
    expect(nextMonthStart('2026-03-31')).toBe('2026-04-01');
  });

  it('принимает только 1-е число не раньше следующего месяца', () => {
    expect(isValidFutureMonthStart('2027-01-01', '2026-12-05')).toBe(true);
    expect(isValidFutureMonthStart('2026-12-01', '2026-12-05')).toBe(false); // текущий — задним числом
    expect(isValidFutureMonthStart('2027-01-02', '2026-12-05')).toBe(false);
    expect(isValidFutureMonthStart('', '2026-12-05')).toBe(false);
  });
});
