import { describe, expect, it } from 'vitest';
import { D } from '../../finance/domain/money.js';
import {
  buildClientWorkMetrics,
  churnMetric,
  combineTimelyPayment,
  coverageMetric,
  formatPercent,
  isActiveClient,
  percent,
  renewalMetric,
  resolveFact,
  retentionMetric,
  riskMetrics,
  timelyPaymentMetric,
  uniqueChildren,
  type ChildFact,
} from './client-metrics.js';
import { isLowAttendance, lowAttendanceDetail } from './risk-rules.js';

const fact = (over: Partial<ChildFact> & { childId: string }): ChildFact => ({
  adminId: 'a1',
  branchId: 'b1',
  statusAtStart: 'ACTIVE',
  mainServiceAtStart: true,
  statusAtEnd: 'ACTIVE',
  mainServiceAtEnd: true,
  renewalRequired: false,
  renewalContinued: false,
  contacted: false,
  ...over,
});
const resolved = (facts: ChildFact[]) => facts.map(resolveFact);

describe('percent / округление', () => {
  it('нулевая и отрицательная база → null, не 0', () => {
    expect(percent(0, 0)).toBeNull();
    expect(percent(5, 0)).toBeNull();
    expect(formatPercent(null)).toBeNull();
  });
  it('1 знак, половина вверх', () => {
    expect(formatPercent(percent(1, 3))).toBe('33.3');
    expect(formatPercent(percent(2, 3))).toBe('66.7');
    expect(formatPercent(percent(1, 16))).toBe('6.3'); // 6.25 → 6.3
    expect(formatPercent(percent(19, 20))).toBe('95.0');
  });
});

describe('isActiveClient (статусы)', () => {
  it('только ACTIVE с основной услугой', () => {
    expect(isActiveClient('ACTIVE', true)).toBe(true);
    expect(isActiveClient('ACTIVE', false)).toBe(false);
    for (const s of ['TRIAL', 'COLD', 'EXPELLED', 'ARCHIVED', null])
      expect(isActiveClient(s, true)).toBe(false);
  });
});

describe('удержание', () => {
  it('база на начало, оставшиеся на конец; процент от базы', () => {
    const facts = resolved([
      fact({ childId: 'c1' }),
      fact({ childId: 'c2' }),
      fact({ childId: 'c3', statusAtEnd: 'EXPELLED', mainServiceAtEnd: false }),
      fact({ childId: 'c4' }),
    ]);
    const m = retentionMetric(facts, '95');
    expect(m).toMatchObject({
      status: 'OK',
      percent: '75.0',
      numerator: 3,
      denominator: 4,
      targetPercent: '95.0',
      meetsTarget: false,
    });
  });
  it('нулевая база → NO_DATA, а не 0 %', () => {
    const m = retentionMetric(resolved([]), '95');
    expect(m).toMatchObject({ status: 'NO_DATA', percent: null, meetsTarget: null });
    const onlyTrial = retentionMetric(
      resolved([fact({ childId: 'c1', statusAtStart: 'TRIAL' })]),
      '95',
    );
    expect(onlyTrial.status).toBe('NO_DATA');
  });
  it('клиент не из базы на начало (пришёл позже) не входит в числитель и знаменатель', () => {
    const facts = resolved([
      fact({ childId: 'c1' }),
      fact({ childId: 'new', statusAtStart: 'TRIAL', mainServiceAtStart: false }),
    ]);
    expect(retentionMetric(facts, '95')).toMatchObject({ numerator: 1, denominator: 1 });
  });
  it('цель настраивается; достижение цели', () => {
    const facts = resolved([fact({ childId: 'c1' })]);
    expect(retentionMetric(facts, '100').meetsTarget).toBe(true);
    expect(retentionMetric(facts, '95').meetsTarget).toBe(true);
  });
  it('ребёнок с двумя услугами/в двух строках закрепления считается один раз', () => {
    const facts = resolved([
      fact({ childId: 'c1', adminId: 'a1' }),
      fact({ childId: 'c1', adminId: 'a2', branchId: 'b2' }),
    ]);
    expect(retentionMetric(facts, '95')).toMatchObject({ numerator: 1, denominator: 1 });
    expect(uniqueChildren(facts)).toHaveLength(1);
  });
  it('перевод между группами не отток: та же услуга остаётся действующей', () => {
    // Перевод меняет версию условий той же услуги, ребёнок активен на начало и конец.
    const facts = resolved([fact({ childId: 'c1' })]);
    expect(churnMetric(facts)).toEqual({ count: 0, percent: '0.0', status: 'OK' });
  });
  it('пауза/отпуск: рабочие статусы не меняют статус ребёнка — не отток', () => {
    // Отпуск/болезнь не отражаются в статусе ребёнка и услуги: факт остаётся ACTIVE + услуга.
    expect(retentionMetric(resolved([fact({ childId: 'c1' })]), '95').percent).toBe('100.0');
  });
  it('услуга закончилась, ребёнок отчислен → отток', () => {
    const facts = resolved([
      fact({ childId: 'c1', statusAtEnd: 'EXPELLED', mainServiceAtEnd: false }),
      fact({ childId: 'c2', mainServiceAtEnd: false }), // ACTIVE без основной услуги = не клиент
      fact({ childId: 'c3' }),
    ]);
    expect(churnMetric(facts)).toEqual({ count: 2, percent: '66.7', status: 'OK' });
  });
  it('отток при нулевой базе: счёт 0, процент null', () => {
    expect(churnMetric(resolved([]))).toEqual({ count: 0, percent: null, status: 'NO_DATA' });
  });
});

describe('продление', () => {
  it('продолжившие / требовалось продление', () => {
    const facts = resolved([
      fact({ childId: 'c1', renewalRequired: true, renewalContinued: true }),
      fact({ childId: 'c2', renewalRequired: true }),
      fact({ childId: 'c3', renewalRequired: true, renewalContinued: true }),
      fact({ childId: 'c4' }),
    ]);
    expect(renewalMetric(facts)).toMatchObject({ percent: '66.7', numerator: 2, denominator: 3 });
  });
  it('никому не требовалось → NO_DATA', () => {
    expect(renewalMetric(resolved([fact({ childId: 'c1' })])).status).toBe('NO_DATA');
  });
  it('клиент с двумя услугами считается один раз; признаки объединяются', () => {
    const facts = resolved([
      fact({ childId: 'c1', renewalRequired: true, renewalContinued: true }),
      fact({ childId: 'c1', renewalRequired: true, renewalContinued: false }),
    ]);
    expect(renewalMetric(facts)).toMatchObject({ numerator: 1, denominator: 1 });
  });
});

describe('покрытие базы', () => {
  it('дети с контактом / закреплённые', () => {
    const facts = resolved([
      fact({ childId: 'c1', contacted: true }),
      fact({ childId: 'c2' }),
      fact({ childId: 'c3', statusAtStart: 'COLD', mainServiceAtStart: false, contacted: true }),
    ]);
    expect(coverageMetric(facts)).toMatchObject({ percent: '66.7', numerator: 2, denominator: 3 });
    expect(coverageMetric([]).status).toBe('NO_DATA');
  });
});

describe('своевременная оплата (2.3.10)', () => {
  it('поступило к 20-му / начислено', () => {
    const m = timelyPaymentMetric([
      { charged: '10000.00', received: '10000.00' },
      { charged: '10000.00', received: '5000.00' },
      { charged: '10000.00', received: '0' },
    ]);
    expect(m).toEqual({
      status: 'OK',
      percent: '50.0',
      numerator: '15000.00',
      denominator: '30000.00',
    });
  });
  it('переплата по начислению не покрывает чужой долг', () => {
    const m = timelyPaymentMetric([
      { charged: '1000', received: '1500' },
      { charged: '1000', received: '0' },
    ]);
    expect(m.percent).toBe('50.0');
  });
  it('нулевые начисления → NO_DATA', () => {
    expect(timelyPaymentMetric([]).status).toBe('NO_DATA');
    expect(timelyPaymentMetric([{ charged: '0', received: '0' }]).status).toBe('NO_DATA');
  });
  it('копейки без float', () => {
    const m = timelyPaymentMetric([
      { charged: '0.10', received: '0.10' },
      { charged: '0.20', received: '0.00' },
    ]);
    expect(m).toMatchObject({ numerator: '0.10', denominator: '0.30', percent: '33.3' });
  });
  it('несколько месяцев суммируются по суммам, не по процентам', () => {
    const a = timelyPaymentMetric([{ charged: '1000', received: '1000' }]);
    const b = timelyPaymentMetric([{ charged: '3000', received: '0' }]);
    expect(combineTimelyPayment([a, b])).toMatchObject({ percent: '25.0', denominator: '4000.00' });
    expect(combineTimelyPayment([])).toMatchObject({ status: 'NO_DATA' });
  });
});

describe('риски и устранённые риски', () => {
  it('нет снимков → NO_DATA', () => {
    expect(riskMetrics([])).toEqual({
      risks: { status: 'NO_DATA', inPeriod: null, atEnd: null },
      resolvedRisks: { status: 'NO_DATA', value: null },
    });
  });
  it('риск был в периоде и снят к концу — устранён', () => {
    const r = riskMetrics([
      { childId: 'c1', date: '2026-12-01', reasons: ['UNPAID_CHARGES'] },
      { childId: 'c1', date: '2026-12-20', reasons: [] },
      { childId: 'c2', date: '2026-12-01', reasons: ['OVERDUE_TASK'] },
      { childId: 'c2', date: '2026-12-20', reasons: ['OVERDUE_TASK'] },
      { childId: 'c3', date: '2026-12-01', reasons: [] },
    ]);
    expect(r.risks).toEqual({ status: 'OK', inPeriod: 2, atEnd: 1 });
    expect(r.resolvedRisks).toEqual({ status: 'OK', value: 1 });
  });
  it('порядок строк не важен: последний снимок определяется по дате', () => {
    const r = riskMetrics([
      { childId: 'c1', date: '2026-12-20', reasons: [] },
      { childId: 'c1', date: '2026-12-01', reasons: ['UNPAID_CHARGES'] },
    ]);
    expect(r.resolvedRisks.value).toBe(1);
  });
});

describe('buildClientWorkMetrics', () => {
  it('«возврат клиентов» и «выполнение задач» — методика не утверждена, не 0', () => {
    const m = buildClientWorkMetrics({
      facts: [fact({ childId: 'c1' })],
      timelyRows: [],
      snapshots: [],
      retentionTargetPercent: D('95'),
    });
    expect(m.returningClients).toEqual({ status: 'METHOD_NOT_APPROVED', value: null });
    expect(m.taskCompletion).toMatchObject({ status: 'METHOD_NOT_APPROVED', percent: null });
    expect(m.assignedChildren).toBe(1);
    expect(m.activeClients).toBe(1);
  });
});

describe('низкая посещаемость (ТЗ 2.4.2)', () => {
  it('строго ниже порога; без проведённых занятий риска нет', () => {
    expect(isLowAttendance({ present: 0, total: 0 }, 70)).toBe(false);
    expect(isLowAttendance({ present: 7, total: 10 }, 70)).toBe(false); // ровно 70 %
    expect(isLowAttendance({ present: 6, total: 10 }, 70)).toBe(true);
    expect(isLowAttendance({ present: 0, total: 1 }, 70)).toBe(true);
  });
  it('описание без персональных данных', () => {
    expect(lowAttendanceDetail({ present: 3, total: 7 }, 30)).toBe('42.9 % (3 из 7) за 30 дн.');
  });
});
