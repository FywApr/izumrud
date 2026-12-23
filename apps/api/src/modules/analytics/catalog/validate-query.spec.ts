import { PERMISSIONS, REPORT_LIMITS, type PermissionCode, type ReportQuery } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { AppException } from '../../../common/errors/app.exception.js';
import { DATASETS } from './datasets.js';
import { buildCatalogView, periodMonths, validateQuery } from './validate-query.js';

const P = PERMISSIONS;
const user = (...codes: PermissionCode[]) => ({ has: (p: PermissionCode) => codes.includes(p) });
const finance = user(P.FINANCE_REPORTS_READ, P.CHILDREN_READ, P.ATTENDANCE_READ);
const TODAY = '2026-12-17';

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppException) return e.code;
    throw e;
  }
  return 'NO_ERROR';
}

const base: ReportQuery = {
  dataset: 'payments',
  measures: ['amount'],
  rows: ['branch'],
  period: { from: '2026-12-01', to: '2026-12-31' },
};

describe('validateQuery (каталог ADR-064)', () => {
  it('принимает корректный запрос и возвращает определения каталога', () => {
    const v = validateQuery(base, finance, TODAY);
    expect(v.dataset.key).toBe('payments');
    expect(v.measures.map((m) => m.key)).toEqual(['amount']);
    expect(v.rows.map((d) => d.key)).toEqual(['branch']);
    expect(v.period).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('по умолчанию период — текущий месяц до сегодняшнего дня', () => {
    const v = validateQuery({ ...base, period: undefined } as ReportQuery, finance, TODAY);
    expect(v.period).toEqual({ from: '2026-12-01', to: TODAY });
  });

  it('неизвестный набор данных, показатель, измерение строки/столбца и фильтра — VALIDATION_ERROR', () => {
    expect(code(() => validateQuery({ ...base, dataset: 'users' }, finance, TODAY))).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      code(() =>
        validateQuery({ ...base, measures: ['amount; DROP TABLE payments'] }, finance, TODAY),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(code(() => validateQuery({ ...base, rows: ['p.amount'] }, finance, TODAY))).toBe(
      'VALIDATION_ERROR',
    );
    expect(code(() => validateQuery({ ...base, columns: ['nope'] }, finance, TODAY))).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      code(() =>
        validateQuery(
          { ...base, filters: [{ dimension: 'child_iin', op: 'eq', value: 'x' }] },
          finance,
          TODAY,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it('набор данных без права источника — FORBIDDEN, а не «нет такого»', () => {
    expect(code(() => validateQuery(base, user(P.CHILDREN_READ), TODAY))).toBe('FORBIDDEN');
  });

  it('ФОТ недоступен без отдельного analytics.fot.read даже при payroll.read', () => {
    const q: ReportQuery = { dataset: 'payroll_fot', measures: ['accrued'], rows: ['month'] };
    expect(code(() => validateQuery(q, user(P.PAYROLL_READ), TODAY))).toBe('FORBIDDEN');
    expect(code(() => validateQuery(q, user(P.ANALYTICS_FOT_READ), TODAY))).toBe('FORBIDDEN');
    expect(code(() => validateQuery(q, user(P.PAYROLL_READ, P.ANALYTICS_FOT_READ), TODAY))).toBe(
      'NO_ERROR',
    );
  });

  it('лимиты: показатели, строки, столбцы, фильтры, период — явные ошибки', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);
    expect(
      code(() =>
        validateQuery({ ...base, measures: many(REPORT_LIMITS.maxMeasures + 1) }, finance, TODAY),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(code(() => validateQuery({ ...base, measures: [] }, finance, TODAY))).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      code(() =>
        validateQuery({ ...base, rows: ['month', 'branch', 'method', 'author'] }, finance, TODAY),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      code(() => validateQuery({ ...base, columns: ['method', 'author'] }, finance, TODAY)),
    ).toBe('VALIDATION_ERROR');
    expect(
      code(() => validateQuery({ ...base, rows: ['branch'], columns: ['branch'] }, finance, TODAY)),
    ).toBe('VALIDATION_ERROR');
    expect(
      code(() =>
        validateQuery(
          { ...base, period: { from: '2024-01-01', to: '2026-12-31' } },
          finance,
          TODAY,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      code(() =>
        validateQuery(
          { ...base, period: { from: '2026-02-30', to: '2026-03-01' } },
          finance,
          TODAY,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      code(() =>
        validateQuery(
          { ...base, period: { from: '2026-12-31', to: '2026-12-01' } },
          finance,
          TODAY,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(periodMonths('2025-01-01', '2026-12-31')).toBe(24);
    expect(
      code(() =>
        validateQuery(
          { ...base, period: { from: '2025-01-01', to: '2026-12-31' } },
          finance,
          TODAY,
        ),
      ),
    ).toBe('NO_ERROR');
  });

  it('значения фильтров валидируются по типу измерения (нет SQL, только параметры)', () => {
    const f = (dimension: string, op: 'eq' | 'in' | 'between', value: string | string[]) =>
      validateQuery({ ...base, filters: [{ dimension, op, value }] }, finance, TODAY);
    expect(code(() => f('branch', 'eq', "x' OR 1=1 --"))).toBe('VALIDATION_ERROR');
    expect(code(() => f('branch', 'eq', '3f2504e0-4f89-11d3-9a0c-0305e82c3301'))).toBe('NO_ERROR');
    expect(code(() => f('source', 'eq', 'CARD'))).toBe('VALIDATION_ERROR');
    expect(code(() => f('source', 'in', ['MANUAL', 'BANK']))).toBe('NO_ERROR');
    expect(code(() => f('month', 'between', ['2026-01', '2026-02']))).toBe('NO_ERROR');
    expect(code(() => f('month', 'between', ['2026-02', '2026-01']))).toBe('VALIDATION_ERROR');
    expect(code(() => f('month', 'between', ['2026-01']))).toBe('VALIDATION_ERROR');
    expect(code(() => f('month', 'eq', ['2026-01']))).toBe('VALIDATION_ERROR');
    expect(code(() => f('branch', 'between', ['a', 'b']))).toBe('VALIDATION_ERROR');
    expect(code(() => f('branch', 'in', []))).toBe('VALIDATION_ERROR');
  });

  it('не-группируемое измерение (филиал лицевых счетов) допустимо только в фильтре', () => {
    const q: ReportQuery = {
      dataset: 'accounts',
      measures: ['balance'],
      rows: ['branch'],
      period: { from: TODAY, to: TODAY },
    };
    expect(code(() => validateQuery(q, finance, TODAY))).toBe('VALIDATION_ERROR');
    expect(
      code(() =>
        validateQuery(
          {
            ...q,
            rows: ['child_status'],
            filters: [
              { dimension: 'branch', op: 'eq', value: '3f2504e0-4f89-11d3-9a0c-0305e82c3301' },
            ],
          },
          finance,
          TODAY,
        ),
      ),
    ).toBe('NO_ERROR');
  });

  it('набор без периода (дети) игнорирует период', () => {
    const v = validateQuery(
      { dataset: 'children', measures: ['children'], rows: ['status'] },
      finance,
      TODAY,
    );
    expect(v.period).toBeNull();
  });
});

describe('каталог для UI', () => {
  it('содержит только доступные по правам наборы и не содержит SQL', () => {
    const view = buildCatalogView(user(P.FINANCE_REPORTS_READ));
    const keys = view.datasets.map((d) => d.key);
    expect(keys).toContain('payments');
    expect(keys).not.toContain('children');
    expect(keys).not.toContain('payroll_fot');
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/SELECT|JOIN |FROM payments|p\.amount/i);
  });

  it('ФОТ виден только с payroll.read + analytics.fot.read; методики без утверждения — в unavailable с ID вопроса', () => {
    const view = buildCatalogView(user(P.PAYROLL_READ, P.ANALYTICS_FOT_READ));
    const fot = view.datasets.find((d) => d.key === 'payroll_fot');
    expect(fot?.measures.every((m) => m.sensitive)).toBe(true);
    expect(fot?.unavailable.map((u) => u.questionId)).toContain('Q-AN-05');
  });

  it('ИИН, телефон, адрес и медданные не входят ни в одно измерение или колонку детализации', () => {
    const forbidden = /iin|phone|email|address|medical|birth|contact|passport|ИИН|телефон/i;
    for (const d of DATASETS) {
      for (const x of d.dimensions) expect(`${x.key} ${x.label}`).not.toMatch(forbidden);
      for (const c of d.drill.columns) expect(`${c.key} ${c.label}`).not.toMatch(forbidden);
    }
  });

  it('внутренняя согласованность определений: ключи уникальны, зависимости JOIN существуют', () => {
    for (const d of DATASETS) {
      const joinKeys = new Set(d.joins.map((j) => j.key));
      expect(new Set(d.measures.map((m) => m.key)).size).toBe(d.measures.length);
      expect(new Set(d.dimensions.map((m) => m.key)).size).toBe(d.dimensions.length);
      for (const k of d.defaultMeasures) expect(d.measures.some((m) => m.key === k)).toBe(true);
      for (const x of d.dimensions)
        for (const n of x.needs ?? []) expect(joinKeys.has(n)).toBe(true);
      for (const m of d.measures) for (const n of m.needs ?? []) expect(joinKeys.has(n)).toBe(true);
      for (const n of d.drill.needs ?? []) expect(joinKeys.has(n)).toBe(true);
      for (const j of d.joins) for (const n of j.requires ?? []) expect(joinKeys.has(n)).toBe(true);
    }
  });
});
