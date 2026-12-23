import { describe, expect, it } from 'vitest';
import {
  METHODOLOGY,
  buildCard,
  deltaOf,
  pendingValue,
  previousPeriod,
  ratioPercent,
  ratioValue,
} from './kpi-core.js';
import { classifyEmployee } from './employee-category.js';

const init = {
  code: 'X',
  label: 'X',
  unit: 'PERCENT' as const,
  period: { from: '2026-12-01', to: '2026-12-31' },
  source: 'test',
  methodology: { ...METHODOLOGY.RENEWAL },
};

describe('previousPeriod', () => {
  it('целый месяц → предыдущий целый месяц', () => {
    expect(previousPeriod({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(previousPeriod({ from: '2027-01-01', to: '2027-01-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });
  it('квартал → предыдущие три месяца; февраль високосного года', () => {
    expect(previousPeriod({ from: '2026-10-01', to: '2026-12-31' })).toEqual({
      from: '2026-07-01',
      to: '2026-09-30',
    });
    expect(previousPeriod({ from: '2028-03-01', to: '2028-03-31' })).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
  });
  it('произвольный интервал → такой же длины непосредственно перед', () => {
    expect(previousPeriod({ from: '2026-12-10', to: '2026-12-16' })).toEqual({
      from: '2026-12-03',
      to: '2026-12-09',
    });
  });
});

describe('deltaOf', () => {
  it('деньги — 2 знака, проценты — 1, счётчики — целые', () => {
    expect(deltaOf('150.50', '100.25', 'MONEY_KZT')).toBe('50.25');
    expect(deltaOf('91.5', '95.0', 'PERCENT')).toBe('-3.5');
    expect(deltaOf('12', '10', 'COUNT')).toBe('2');
  });
  it('нет одного из значений → null', () => {
    expect(deltaOf(null, '1', 'COUNT')).toBeNull();
    expect(deltaOf('1', null, 'COUNT')).toBeNull();
  });
});

describe('ratio', () => {
  it('нулевой знаменатель — NO_DATA, а не 0 %', () => {
    expect(ratioPercent(0, 0)).toBeNull();
    expect(ratioValue(0, 0, ['a', 'b']).status).toBe('NO_DATA');
    expect(ratioValue(1, 3, ['a', 'b']).value).toBe('33.3');
  });
});

describe('buildCard', () => {
  it('методика не утверждена → число не выводится, даже если передано', () => {
    const card = buildCard(
      { ...init, methodology: { ...METHODOLOGY.TURNOVER } },
      { ...pendingValue('нет методики'), value: '999.00' },
      null,
    );
    expect(card.status).toBe('METHODOLOGY_PENDING');
    expect(card.value).toBeNull();
    expect(card.delta).toBeNull();
    expect(card.methodology.questionId).toBe('Q-AN-01');
    expect(card.reason).toBe('нет методики');
  });
  it('динамика: значение, предыдущее и дельта', () => {
    const card = buildCard(
      init,
      { status: 'OK', value: '90.0' },
      {
        period: { from: '2026-11-01', to: '2026-11-30' },
        result: { status: 'OK', value: '95.0' },
      },
    );
    expect(card.value).toBe('90.0');
    expect(card.previous?.value).toBe('95.0');
    expect(card.delta).toBe('-5.0');
  });
  it('предыдущий период без данных → дельты нет', () => {
    const card = buildCard(
      init,
      { status: 'OK', value: '90.0' },
      {
        period: { from: '2026-11-01', to: '2026-11-30' },
        result: { status: 'NO_DATA', value: null },
      },
    );
    expect(card.previous?.value).toBeNull();
    expect(card.delta).toBeNull();
  });
  it('нет доступа — число скрыто', () => {
    const card = buildCard(init, { status: 'NO_ACCESS', value: '5' }, null);
    expect(card.value).toBeNull();
    expect(card.reason).toMatch(/прав/);
  });
});

describe('реестр методик', () => {
  it('каждая неутверждённая методика имеет вопрос', () => {
    for (const m of Object.values(METHODOLOGY))
      if (m.basis === 'PENDING') expect(m.questionId).toMatch(/^Q-/);
  });
});

describe('classifyEmployee (Q-AN-03, временное правило)', () => {
  it('приоритет: тренер > администратор > МОП > другие', () => {
    expect(classifyEmployee({ isCoach: true, roleCodes: ['administrator'] })).toBe('COACH');
    expect(
      classifyEmployee({ isCoach: false, roleCodes: ['administrator', 'sales_manager'] }),
    ).toBe('ADMINISTRATOR');
    expect(classifyEmployee({ isCoach: false, roleCodes: ['renewal_manager'] })).toBe(
      'ADMINISTRATOR',
    );
    expect(classifyEmployee({ isCoach: false, roleCodes: ['sales_manager'] })).toBe('MOP');
    expect(classifyEmployee({ isCoach: false, roleCodes: ['branch_manager'] })).toBe('OTHER');
    expect(classifyEmployee({ isCoach: false, roleCodes: [] })).toBe('OTHER');
  });
});
