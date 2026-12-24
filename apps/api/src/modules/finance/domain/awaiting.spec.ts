import { describe, expect, it } from 'vitest';
import { awaitingState, type AwaitingCharge } from './awaiting.js';
import { D } from './money.js';

const ch = (id: string, period: string, net: string, paid: string): AwaitingCharge => ({
  id,
  period,
  accrualDate: period,
  net: D(net),
  paid: D(paid),
  remaining: D(net).sub(D(paid)).gt(0) ? D(net).sub(D(paid)) : D(0),
});

describe('awaitingState (ADR-087)', () => {
  it('нет начислений — не ожидает оплаты', () => {
    expect(awaitingState([]).status).toBeNull();
  });
  it('первое начисление без оплат — UNPAID', () => {
    const r = awaitingState([ch('a', '2026-12-01', '20000', '0')]);
    expect(r.status).toBe('UNPAID');
    expect(r.payable.toFixed(2)).toBe('20000.00');
    expect(r.openChargeIds).toEqual(['a']);
  });
  it('частичная оплата первого — PARTIAL', () => {
    expect(awaitingState([ch('a', '2026-12-01', '20000', '5000')]).status).toBe('PARTIAL');
  });
  it('первое оплачено, позже долг — это должник, не «ожидает оплаты»', () => {
    const r = awaitingState([
      ch('a', '2026-12-01', '20000', '20000'),
      ch('b', '2027-01-01', '20000', '0'),
    ]);
    expect(r.status).toBeNull();
    expect(r.payable.toFixed(2)).toBe('20000.00');
  });
  it('нулевое первое начисление (ваучер без доплаты) — не ожидает оплаты', () => {
    expect(awaitingState([ch('a', '2026-12-01', '0', '0')]).status).toBeNull();
  });
});
