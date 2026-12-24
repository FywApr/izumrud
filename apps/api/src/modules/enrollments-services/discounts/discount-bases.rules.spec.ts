import { describe, expect, it } from 'vitest';
import { RuleViolation, resolveDiscount } from '../domain/enrollment-rules.js';
import {
  availability,
  basisStatus,
  daysBetween,
  effectiveUntil,
  firstOfNextMonth,
  largeFamilyDocumentProblem,
  missingFields,
  monthLabel,
  pickCertificate,
  type BasisFacts,
} from './discount-bases.rules.js';

const basis = (over: Partial<BasisFacts> = {}): BasisFacts => ({
  type: 'LARGE_FAMILY',
  percent: '10.00',
  validFrom: '2026-12-01',
  validUntil: null,
  reason: null,
  archived: false,
  ...over,
});
const doc = (expiresAt: string | null, active = true, id = 'd1') => ({ id, expiresAt, active });

describe('основания скидок: чистые правила (С1, С3, С4)', () => {
  it('«Многодетная»: срок берётся из удостоверения, меньший из двух', () => {
    expect(effectiveUntil(basis(), doc('2027-09-01'))).toBe('2027-09-01');
    expect(effectiveUntil(basis({ validUntil: '2027-03-01' }), doc('2027-09-01'))).toBe(
      '2027-03-01',
    );
    expect(
      effectiveUntil(basis({ type: 'OTHER', validUntil: '2027-03-01' }), doc('2026-12-31')),
    ).toBe('2027-03-01');
  });

  it('С3: нет документа / нет срока / просрочен → недоступно; действующий → доступно', () => {
    expect(availability(basis(), null, '2026-12-23')).toMatchObject({
      ok: false,
      code: 'DOCUMENT_MISSING',
    });
    expect(availability(basis(), doc(null), '2026-12-23')).toMatchObject({
      ok: false,
      code: 'DOCUMENT_MISSING',
    });
    expect(availability(basis(), doc('2026-12-22'), '2026-12-23')).toMatchObject({
      ok: false,
      code: 'DOCUMENT_EXPIRED',
    });
    expect(availability(basis(), doc('2026-12-23'), '2026-12-23')).toEqual({
      ok: true,
      validUntil: '2026-12-23',
    });
  });

  it('основание: ещё не началось / срок истёк / архив — статусы', () => {
    expect(
      availability(basis({ type: 'OTHER', validFrom: '2027-01-01' }), null, '2026-12-23'),
    ).toMatchObject({
      code: 'BASIS_NOT_STARTED',
    });
    const other = basis({ type: 'OTHER', validUntil: '2026-12-01' });
    expect(availability(other, null, '2026-12-23')).toMatchObject({ code: 'BASIS_EXPIRED' });
    expect(basisStatus(other, null, '2026-12-23')).toBe('EXPIRED');
    expect(basisStatus(basis({ archived: true }), doc('2027-01-01'), '2026-12-23')).toBe(
      'ARCHIVED',
    );
    expect(basisStatus(basis(), doc('2027-01-01'), '2026-12-23')).toBe('ACTIVE');
    expect(basisStatus(basis(), doc('2026-01-01'), '2026-12-23')).toBe('DOCUMENT_EXPIRED');
  });

  it('удостоверение: берётся действующее с наибольшим сроком; архивные не считаются', () => {
    expect(pickCertificate([])).toBeNull();
    expect(pickCertificate([doc('2030-01-01', false, 'old')])).toBeNull();
    expect(pickCertificate([doc('2027-01-01', true, 'a'), doc('2028-01-01', true, 'b')])?.id).toBe(
      'b',
    );
    expect(largeFamilyDocumentProblem([], '2026-12-23')).toMatch(/загруженном удостоверении/);
    expect(largeFamilyDocumentProblem([doc(null)], '2026-12-23')).toMatch(/не указан срок/);
    expect(largeFamilyDocumentProblem([doc('2026-12-01')], '2026-12-23')).toMatch(/просрочено/);
    expect(largeFamilyDocumentProblem([doc('2027-12-01')], '2026-12-23')).toBeNull();
  });

  it('незаполненные поля формы определяются по правилам ТЗ 2.1.11', () => {
    expect(
      missingFields({
        type: 'LARGE_FAMILY',
        percent: null,
        validUntil: null,
        relativeChildId: null,
        reason: null,
      }),
    ).toEqual(['percent', 'validUntil']);
    expect(
      missingFields({
        type: 'FAMILY',
        percent: '5.00',
        validUntil: null,
        relativeChildId: null,
        reason: null,
      }),
    ).toEqual(['relativeChildId']);
    expect(
      missingFields({
        type: 'OTHER',
        percent: '5.00',
        validUntil: null,
        relativeChildId: null,
        reason: ' ',
      }),
    ).toEqual(['reason']);
    expect(
      missingFields({
        type: 'PREPAY_12',
        percent: null,
        validUntil: null,
        relativeChildId: null,
        reason: null,
      }),
    ).toEqual([]);
  });

  it('даты: дни до срока, 1-е число следующего месяца, название месяца', () => {
    expect(daysBetween('2026-12-23', '2027-01-22')).toBe(30);
    expect(firstOfNextMonth('2026-12-23')).toBe('2027-01-01');
    expect(firstOfNextMonth('2026-02-28')).toBe('2026-03-01');
    expect(monthLabel('2027-01-01')).toBe('января 2027');
  });

  it('С5: нарушения неполной скидки несут поле формы', () => {
    const ctx = {
      category: 'GROUP' as const,
      saleType: 'FIRST_SALE' as const,
      durationMonths: 1,
      startDate: '2026-12-23',
      canGrantSpecial: false,
    };
    const field = (input: Parameters<typeof resolveDiscount>[0]) => {
      try {
        resolveDiscount(input, ctx);
      } catch (e) {
        return e instanceof RuleViolation ? e.field : 'other';
      }
      return null;
    };
    expect(field({ type: 'OTHER', reason: 'x' })).toBe('discount.percent');
    expect(field({ type: 'LARGE_FAMILY', percent: '5' })).toBe('discount.validUntil');
    expect(field({ type: 'FAMILY', percent: '5' })).toBe('discount.relativeChildId');
    expect(field({ type: 'OTHER', percent: '5' })).toBe('discount.reason');
    expect(field({ type: 'SPECIAL', percent: '5', reason: 'x' })).toBe('discount.type');
  });
});
