import type { PaymentMethodView } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import {
  EMPTY_ACCEPT_PAYMENT,
  effectiveAmount,
  mapPaymentFieldErrors,
  organizationOfBranch,
  validateAcceptPayment,
} from './accept-payment';

const msg = {
  amount: 'amount-bad',
  methodId: 'method-bad',
  reference: 'ref-required',
  referenceLong: 'ref-long',
};
const method = (id: string, requiresReference: boolean): PaymentMethodView =>
  ({ id, name: id, channel: null, status: 'ACTIVE', requiresReference }) as PaymentMethodView;
const methods = [method('cash', false), method('kaspi', true)];
const on = { ...EMPTY_ACCEPT_PAYMENT, enabled: true };

describe('validateAcceptPayment', () => {
  it('выключенный блок не отправляется и не даёт ошибок', () => {
    expect(validateAcceptPayment(EMPTY_ACCEPT_PAYMENT, '100.00', methods, msg)).toEqual({
      input: null,
      errors: {},
    });
  });

  it('сумма по умолчанию — подсказка; ручная сумма главнее', () => {
    expect(effectiveAmount(on, '24000.00')).toBe('24000.00');
    expect(effectiveAmount({ ...on, amount: '500' }, '24000.00')).toBe('500');
  });

  it('требует способ и корректную сумму', () => {
    const r = validateAcceptPayment({ ...on, amount: '0' }, '', methods, msg);
    expect(r.input).toBeNull();
    expect(r.errors).toMatchObject({ amount: 'amount-bad', methodId: 'method-bad' });
    expect(
      validateAcceptPayment({ ...on, amount: '10.123', methodId: 'cash' }, '', methods, msg).errors
        .amount,
    ).toBe('amount-bad');
  });

  it('способ вне списка организации не принимается', () => {
    expect(
      validateAcceptPayment({ ...on, methodId: 'foreign' }, '100.00', methods, msg).errors.methodId,
    ).toBe('method-bad');
  });

  it('номер чека обязателен только для способа с requiresReference', () => {
    const base = { ...on, methodId: 'kaspi' };
    expect(validateAcceptPayment(base, '100.00', methods, msg).errors.externalReference).toBe(
      'ref-required',
    );
    expect(
      validateAcceptPayment({ ...base, externalReference: '   ' }, '100.00', methods, msg).input,
    ).toBeNull();
    expect(
      validateAcceptPayment({ ...base, externalReference: ' K-1 ' }, '100.00', methods, msg).input,
    ).toEqual({ amount: '100.00', methodId: 'kaspi', externalReference: 'K-1' });
    expect(
      validateAcceptPayment({ ...on, methodId: 'cash' }, '100.00', methods, msg).input,
    ).toEqual({ amount: '100.00', methodId: 'cash' });
  });

  it('номер длиннее 100 символов отклоняется', () => {
    const r = validateAcceptPayment(
      { ...on, methodId: 'cash', externalReference: 'x'.repeat(101) },
      '100.00',
      methods,
      msg,
    );
    expect(r.errors.externalReference).toBe('ref-long');
  });
});

describe('mapPaymentFieldErrors', () => {
  it('разбирает payment.* и externalReference из details 400', () => {
    const e = new ApiError(400, 'VALIDATION_ERROR', 'x', undefined, [
      { field: 'payment.amount', messages: ['a1', 'a2'] },
      { field: 'payment.methodId', messages: ['m'] },
      { field: 'externalReference', messages: ['r'] },
      { field: 'other', messages: ['o'] },
    ]);
    expect(mapPaymentFieldErrors(e)).toEqual({
      amount: 'a1; a2',
      methodId: 'm',
      externalReference: 'r',
    });
    expect(mapPaymentFieldErrors(new Error('boom'))).toEqual({});
  });
});

describe('organizationOfBranch', () => {
  it('находит организацию филиала; без филиала — undefined', () => {
    const b = [{ id: 'b1', organization: { id: 'o1' } }, { id: 'b2' }];
    expect(organizationOfBranch(b, 'b1')).toBe('o1');
    expect(organizationOfBranch(b, 'b2')).toBeUndefined();
    expect(organizationOfBranch(b, undefined)).toBeUndefined();
    expect(organizationOfBranch(undefined, 'b1')).toBeUndefined();
  });
});
