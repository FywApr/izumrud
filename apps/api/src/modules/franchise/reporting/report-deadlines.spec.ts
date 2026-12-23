import { describe, expect, it } from 'vitest';
import { defaultWorkingDay } from '../../tasks/business-calendar.js';
import {
  completedPeriodStarts,
  dueAtOfDate,
  hqDeadlines,
  periodEnd,
  periodicDueDate,
  reminderDue,
  revisionDueAt,
} from './report-deadlines.js';

const calendar = defaultWorkingDay(new Map());

describe('Сроки отчётности франчайзи (ТЗ 2.5.18)', () => {
  it('ежемесячный срок — 5-е число следующего месяца', () => {
    // 05.01.2027 — вторник
    expect(periodicDueDate('MONTHLY', '2026-12-01', 5, calendar)).toBe('2027-01-05');
  });

  it('нерабочее 5-е переносится на следующий рабочий день', () => {
    // 05.12.2026 — суббота → понедельник 07.12
    expect(periodicDueDate('MONTHLY', '2026-11-01', 5, calendar)).toBe('2026-12-07');
  });

  it('учитывает исключения календаря организации (праздник)', () => {
    const holiday = defaultWorkingDay(new Map([['2027-01-05', false]]));
    expect(periodicDueDate('MONTHLY', '2026-12-01', 5, holiday)).toBe('2027-01-06');
  });

  it('квартальный срок — после конца квартала', () => {
    expect(periodEnd('QUARTERLY', '2026-10-01')).toBe('2026-12-31');
    expect(periodicDueDate('QUARTERLY', '2026-10-01', 5, calendar)).toBe('2027-01-05');
  });

  it('срок — конец указанной даты по Алматы (UTC+5)', () => {
    expect(dueAtOfDate('2027-01-05').toISOString()).toBe('2027-01-05T19:00:00.000Z');
  });

  it('доработка — 2 рабочих дня; выходные не считаются', () => {
    // пятница 18:00 по Алматы → вторник 18:00
    const returned = new Date('2026-12-18T13:00:00.000Z');
    expect(revisionDueAt(returned, 2, calendar).toISOString()).toBe('2026-12-22T13:00:00.000Z');
  });

  it('срок ответа ГО — 2 рабочих дня, эскалация — ещё 1', () => {
    const submitted = new Date('2026-12-17T07:00:00.000Z'); // четверг
    const { reviewDueAt, escalationDueAt } = hqDeadlines(submitted, 2, 1, calendar);
    expect(reviewDueAt.toISOString()).toBe('2026-12-21T07:00:00.000Z'); // понедельник
    expect(escalationDueAt.toISOString()).toBe('2026-12-22T07:00:00.000Z');
  });

  it('завершённые периоды — только начавшиеся после даты подключения', () => {
    expect(completedPeriodStarts('MONTHLY', '2026-10-15', '2026-12-17')).toEqual(['2026-11-01']);
    expect(completedPeriodStarts('MONTHLY', '2026-10-15', '2027-01-02')).toEqual([
      '2026-11-01',
      '2026-12-01',
    ]);
    expect(completedPeriodStarts('QUARTERLY', '2026-06-01', '2027-01-02')).toEqual([
      '2026-07-01',
      '2026-10-01',
    ]);
  });

  it('напоминания за 3 и 1 день: наименьшее открытое окно, не открытое при установке срока', () => {
    const due = new Date('2027-01-05T19:00:00.000Z');
    const set = new Date('2026-12-31T19:00:00.000Z');
    const at = (iso: string) => new Date(iso);
    expect(reminderDue(due, set, at('2027-01-01T00:00:00.000Z'), [3, 1])).toBeNull();
    expect(reminderDue(due, set, at('2027-01-02T20:00:00.000Z'), [3, 1])).toBe(3);
    expect(reminderDue(due, set, at('2027-01-04T20:00:00.000Z'), [3, 1])).toBe(1);
    // срок установлен за 2 дня: окно «за 3 дня» уже было открыто — только «за 1 день»
    const late = new Date('2027-01-03T19:00:00.000Z');
    expect(reminderDue(due, late, at('2027-01-03T20:00:00.000Z'), [3, 1])).toBeNull();
    expect(reminderDue(due, late, at('2027-01-04T20:00:00.000Z'), [3, 1])).toBe(1);
    // после срока напоминаний нет
    expect(reminderDue(due, set, at('2027-01-05T19:00:00.000Z'), [3, 1])).toBeNull();
  });
});
