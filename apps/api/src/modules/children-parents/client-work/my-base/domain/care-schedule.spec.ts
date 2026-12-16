import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CARE_SETTINGS,
  addDays,
  anniversaryInWindow,
  careBeforeRenewal,
  careDay3,
  carePaymentReminder,
  careQuarterly,
  careWeek2,
  completedMonthInWindow,
  eventDedupeKey,
  inWindow,
  isGoodNps,
  isLeapYear,
  isMonthWithoutAbsences,
  quarterEnd,
  quarterKey,
  quarterStart,
  sameDayInYear,
  sectionPriority,
  yearsWord,
} from './care-schedule.js';

const CHILD = '0190a000-0000-7000-8000-000000000001';

describe('плановая забота (ТЗ 2.4.2)', () => {
  it('значения по умолчанию — из ТЗ: 3-й день, 2-я неделя, за 3 дня до месяца', () => {
    expect(DEFAULT_CARE_SETTINGS.day3Day).toBe(3);
    expect(DEFAULT_CARE_SETTINGS.week2Day).toBe(8);
    expect(DEFAULT_CARE_SETTINGS.paymentReminderDays).toBe(3);
    expect(DEFAULT_CARE_SETTINGS.quarterlyEnabled).toBe(true);
  });

  it('3-й день: день 1 — дата начала услуги', () => {
    expect(careDay3('2026-12-01', 3)).toEqual({ occasionOn: '2026-12-03', dueOn: '2026-12-03' });
    // Переход через месяц/год.
    expect(careDay3('2026-12-30', 3).occasionOn).toBe('2027-01-01');
  });

  it('2-я неделя: с 8-го дня, срок — 14-й день', () => {
    expect(careWeek2('2026-12-01', 8)).toEqual({ occasionOn: '2026-12-08', dueOn: '2026-12-14' });
    expect(careWeek2('2026-12-01', 10).dueOn).toBe('2026-12-14');
  });

  it('перед первым продлением: за N дней до плановой даты окончания', () => {
    expect(careBeforeRenewal('2027-01-31', 7)).toEqual({
      occasionOn: '2027-01-24',
      dueOn: '2027-01-31',
    });
  });

  it('напоминание об оплате: за 3 дня до 1-го числа, до конца месяца', () => {
    expect(carePaymentReminder('2026-12-28', 3)).toBeNull();
    expect(carePaymentReminder('2026-12-29', 3)).toEqual({
      occasionOn: '2026-12-29',
      dueOn: '2026-12-31',
      period: '2027-01',
      monthStart: '2027-01-01',
    });
    expect(carePaymentReminder('2026-12-31', 3)?.period).toBe('2027-01');
    expect(carePaymentReminder('2027-01-01', 3)).toBeNull();
    // Февраль невисокосного года: 1 марта − 3 дня = 26 февраля.
    expect(carePaymentReminder('2027-02-26', 3)?.period).toBe('2027-03');
    expect(carePaymentReminder('2028-02-26', 3)).toBeNull();
    expect(carePaymentReminder('2028-02-27', 3)?.dueOn).toBe('2028-02-29');
  });

  it('квартал: ключ, начало и конец', () => {
    expect(quarterKey('2026-12-14')).toBe('2026-Q4');
    expect(quarterKey('2027-01-01')).toBe('2027-Q1');
    expect(quarterStart('2026-11-30')).toBe('2026-10-01');
    expect(quarterEnd('2026-11-30')).toBe('2026-12-31');
    expect(quarterEnd('2028-02-10')).toBe('2028-03-31');
    expect(quarterEnd('2027-05-10')).toBe('2027-06-30');
    expect(careQuarterly('2026-12-14')).toEqual({
      occasionOn: '2026-12-14',
      dueOn: '2026-12-31',
      period: '2026-Q4',
    });
  });
});

describe('окно генерации', () => {
  it('дата в окне [сегодня − 7, сегодня]', () => {
    expect(inWindow('2026-12-14', '2026-12-14')).toBe(true);
    expect(inWindow('2026-12-07', '2026-12-14')).toBe(true);
    expect(inWindow('2026-12-06', '2026-12-14')).toBe(false);
    expect(inWindow('2026-12-15', '2026-12-14')).toBe(false);
  });

  it('месяц без пропусков оценивается в первые дни следующего месяца', () => {
    expect(completedMonthInWindow('2027-01-03')).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      period: '2026-12',
      occasionOn: '2027-01-01',
    });
    expect(completedMonthInWindow('2027-01-09')).toBeNull();
    expect(completedMonthInWindow('2028-03-01')?.to).toBe('2028-02-29');
  });
});

describe('позитивные поводы', () => {
  it('день рождения и годовщина: 29 февраля в невисокосный год → 28 февраля', () => {
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(sameDayInYear('2020-02-29', 2027)).toBe('2027-02-28');
    expect(sameDayInYear('2020-02-29', 2028)).toBe('2028-02-29');
    expect(anniversaryInWindow('2020-02-29', '2027-02-28')).toEqual({
      date: '2027-02-28',
      years: 7,
    });
    expect(anniversaryInWindow('2020-02-29', '2028-02-28')).toBeNull();
    expect(anniversaryInWindow('2020-02-29', '2028-02-29')).toEqual({
      date: '2028-02-29',
      years: 8,
    });
  });

  it('повод на стыке годов относится к прошлому году', () => {
    expect(anniversaryInWindow('2019-12-30', '2027-01-03')).toEqual({
      date: '2026-12-30',
      years: 7,
    });
  });

  it('годовщина 0 (сама дата начала) — не повод; будущая дата — не повод', () => {
    expect(anniversaryInWindow('2026-12-10', '2026-12-14')).toBeNull();
    expect(anniversaryInWindow('2025-12-20', '2026-12-14')).toBeNull();
    expect(anniversaryInWindow('2025-12-14', '2026-12-14')).toEqual({
      date: '2026-12-14',
      years: 1,
    });
  });

  it('месяц без пропусков: есть посещения и нет «Не пришёл»', () => {
    expect(isMonthWithoutAbsences({ present: 8, absent: 0 })).toBe(true);
    expect(isMonthWithoutAbsences({ present: 7, absent: 1 })).toBe(false);
    expect(isMonthWithoutAbsences({ present: 0, absent: 0 })).toBe(false);
  });

  it('хороший NPS — не ниже порога; порог null — повода нет', () => {
    expect(isGoodNps(9, 9)).toBe(true);
    expect(isGoodNps(8, 9)).toBe(false);
    expect(isGoodNps(10, null)).toBe(false);
  });

  it('склонение «год/года/лет»', () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25].map(yearsWord)).toEqual([
      'год',
      'года',
      'лет',
      'лет',
      'лет',
      'год',
      'года',
      'лет',
    ]);
  });
});

describe('дедупликация и приоритет', () => {
  it('ключ = ребёнок + вид + период; один и тот же факт → один ключ', () => {
    expect(eventDedupeKey('CARE_DAY3', CHILD, '2026-12-01')).toBe(
      `cw:CARE_DAY3:${CHILD}:2026-12-01`,
    );
    expect(eventDedupeKey('POSITIVE_BIRTHDAY', CHILD, '2026')).toBe(
      eventDedupeKey('POSITIVE_BIRTHDAY', CHILD, '2026'),
    );
    expect(eventDedupeKey('POSITIVE_BIRTHDAY', CHILD, '2027')).not.toBe(
      eventDedupeKey('POSITIVE_BIRTHDAY', CHILD, '2026'),
    );
    // Помещается в tasks.source_key (VARCHAR 120) при периоде-UUID.
    expect(eventDedupeKey('POSITIVE_MONTH_NO_ABSENCES', CHILD, CHILD).length).toBeLessThanOrEqual(
      120,
    );
  });

  it('приоритет раздела', () => {
    expect(sectionPriority('RISK')).toBe('HIGH');
    expect(sectionPriority('FOLLOW_UP')).toBe('HIGH');
    expect(sectionPriority('CARE')).toBe('NORMAL');
    expect(sectionPriority('POSITIVE')).toBe('LOW');
  });

  it('addDays через границы', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
});
