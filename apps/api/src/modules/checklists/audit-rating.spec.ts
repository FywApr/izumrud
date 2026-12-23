import { describe, expect, it } from 'vitest';
import {
  computeAuditRating,
  methodologyIssues,
  pendingRating,
  type ApprovedMethodology,
} from './audit-rating.js';

const m = (over: Partial<ApprovedMethodology['params']> = {}): ApprovedMethodology => ({
  id: 'x',
  version: 3,
  formula: 'WEIGHTED_PASS_SHARE',
  params: { scale: '100', defaultItemWeight: '1', decimals: 1, criticalCap: null, ...over },
  thresholds: [
    { min: '0', label: 'низкий' },
    { min: '60', label: 'средний' },
    { min: '90', label: 'высокий' },
  ],
});
const verdicts = (o: Record<string, 'PASS' | 'FAIL' | 'NOT_APPLICABLE' | null>) =>
  new Map(Object.entries(o));

describe('audit-rating', () => {
  it('без утверждённой методики — METHODOLOGY_PENDING без числа', () => {
    expect(pendingRating()).toMatchObject({ value: null, status: 'METHODOLOGY_PENDING' });
  });

  it('взвешенная доля: веса пунктов и вес по умолчанию; не применимо и неотвеченные не оцениваются', () => {
    const r = computeAuditRating(
      {
        items: [
          { id: 'a', weight: '3' },
          { id: 'b', weight: null },
          { id: 'c', weight: '1' },
          { id: 'd', weight: '5' },
        ],
        verdicts: verdicts({ a: 'PASS', b: 'FAIL', c: 'NOT_APPLICABLE', d: null }),
        criticalFindings: 0,
      },
      m(),
    );
    // PASS = 3, оцениваемых = 3 + 1 = 4 → 75.0
    expect(r).toMatchObject({
      value: '75.0',
      status: 'CALCULATED',
      level: 'средний',
      capped: false,
    });
  });

  it('критическое нарушение ограничивает рейтинг сверху параметром методики', () => {
    const r = computeAuditRating(
      {
        items: [{ id: 'a', weight: null }],
        verdicts: verdicts({ a: 'PASS' }),
        criticalFindings: 1,
      },
      m({ criticalCap: { maxValue: '59' } }),
    );
    expect(r).toMatchObject({ value: '59.0', capped: true, level: 'низкий' });
    const free = computeAuditRating(
      {
        items: [{ id: 'a', weight: null }],
        verdicts: verdicts({ a: 'PASS' }),
        criticalFindings: 1,
      },
      m(),
    );
    expect(free.value).toBe('100.0');
  });

  it('нет оцениваемых пунктов — NO_DATA', () => {
    expect(
      computeAuditRating(
        {
          items: [{ id: 'a', weight: null }],
          verdicts: verdicts({ a: 'NOT_APPLICABLE' }),
          criticalFindings: 0,
        },
        m(),
      ).status,
    ).toBe('NO_DATA');
  });

  it('проверка параметров методики', () => {
    expect(methodologyIssues(m().params, m().thresholds)).toEqual([]);
    expect(
      methodologyIssues({ ...m().params, scale: '0', decimals: 9 }, [{ min: 'x', label: ' ' }])
        .length,
    ).toBeGreaterThan(2);
    expect(
      methodologyIssues({ ...m().params, criticalCap: { maxValue: '150' } }, []).join(),
    ).toContain('criticalCap');
  });
});
