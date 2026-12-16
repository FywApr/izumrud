import { describe, expect, it } from 'vitest';
import { aggregateDocumentStatus, computeDocumentStatus, daysBetween } from './document-status.js';

const today = '2026-12-10';

describe('computeDocumentStatus', () => {
  it('без срока действует', () => {
    expect(computeDocumentStatus(null, today, 30)).toBe('VALID');
  });
  it('далеко от окончания — действует', () => {
    expect(computeDocumentStatus('2027-03-01', today, 30)).toBe('VALID');
  });
  it('граница порога включительно — истекает', () => {
    expect(computeDocumentStatus('2027-01-09', today, 30)).toBe('EXPIRING');
    expect(computeDocumentStatus('2027-01-10', today, 30)).toBe('VALID');
  });
  it('в последний день срока ещё не истёк', () => {
    expect(computeDocumentStatus(today, today, 30)).toBe('EXPIRING');
  });
  it('на следующий день после срока — истёк', () => {
    expect(computeDocumentStatus('2026-12-09', today, 30)).toBe('EXPIRED');
  });
  it('порог зависит от настройки', () => {
    expect(computeDocumentStatus('2026-12-20', today, 5)).toBe('VALID');
    expect(computeDocumentStatus('2026-12-20', today, 10)).toBe('EXPIRING');
  });
});

describe('daysBetween', () => {
  it('считает через границу месяца и високосный год', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-10', '2026-12-09')).toBe(-1);
  });
});

describe('aggregateDocumentStatus', () => {
  const base = { today, expiringDays: 30 };
  it('тренер без справок — отсутствует (при праве на чувствительные)', () => {
    expect(
      aggregateDocumentStatus({ ...base, documents: [], isCoach: true, includeSensitive: true }),
    ).toBe('MISSING');
  });
  it('без права на чувствительные справки статус по ним не раскрывается', () => {
    expect(
      aggregateDocumentStatus({
        ...base,
        documents: [{ type: 'TB_CERT', validUntil: '2020-01-01' }],
        isCoach: true,
        includeSensitive: false,
      }),
    ).toBeNull();
  });
  it('худший статус побеждает: истёк > отсутствует > истекает > действует', () => {
    const docs = [
      { type: 'PSYCHONEURO_CERT' as const, validUntil: '2030-01-01' },
      { type: 'TB_CERT' as const, validUntil: '2026-12-15' },
      { type: 'NARCO_CERT' as const, validUntil: '2026-01-01' },
    ];
    expect(
      aggregateDocumentStatus({ ...base, documents: docs, isCoach: true, includeSensitive: true }),
    ).toBe('EXPIRED');
    expect(
      aggregateDocumentStatus({
        ...base,
        documents: docs.slice(0, 2),
        isCoach: true,
        includeSensitive: true,
      }),
    ).toBe('MISSING');
    expect(
      aggregateDocumentStatus({
        ...base,
        documents: docs.slice(0, 2),
        isCoach: false,
        includeSensitive: true,
      }),
    ).toBe('EXPIRING');
  });
  it('не тренер без документов — нет оценки', () => {
    expect(
      aggregateDocumentStatus({ ...base, documents: [], isCoach: false, includeSensitive: true }),
    ).toBeNull();
  });
});
