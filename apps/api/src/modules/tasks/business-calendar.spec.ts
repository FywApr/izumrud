import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  addBusinessDays,
  addBusinessMs,
  businessMsBetween,
  defaultWorkingDay,
  localDate,
} from './business-calendar.js';

const TZ = 'Asia/Almaty'; // UTC+5
const at = (iso: string) => new Date(iso);
const workdays = defaultWorkingDay(new Map());

describe('рабочий календарь (ТЗ 2.1.29)', () => {
  it('2 рабочих дня от пятницы — вторник, выходные не считаются', () => {
    const due = addBusinessDays(at('2026-11-20T15:00:00+05:00'), 2, TZ, workdays);
    expect(due.toISOString()).toBe(at('2026-11-24T15:00:00+05:00').toISOString());
  });

  it('праздник по календарю организации сдвигает срок', () => {
    const calendar = defaultWorkingDay(new Map([['2026-11-23', false]]));
    const due = addBusinessDays(at('2026-11-20T15:00:00+05:00'), 2, TZ, calendar);
    expect(localDate(due, TZ)).toBe('2026-11-25');
  });

  it('рабочая суббота (перенос) учитывается', () => {
    const calendar = defaultWorkingDay(new Map([['2026-11-21', true]]));
    const due = addBusinessDays(at('2026-11-20T15:00:00+05:00'), 2, TZ, calendar);
    expect(due.toISOString()).toBe(at('2026-11-23T15:00:00+05:00').toISOString());
  });

  it('отправка в выходной: срок отсчитывается с начала следующего рабочего дня', () => {
    const due = addBusinessDays(at('2026-11-22T12:00:00+05:00'), 2, TZ, workdays);
    expect(due.toISOString()).toBe(at('2026-11-25T00:00:00+05:00').toISOString());
  });

  it('рабочее время между моментами — без выходных', () => {
    const ms = businessMsBetween(
      at('2026-11-20T12:00:00+05:00'),
      at('2026-11-24T12:00:00+05:00'),
      TZ,
      workdays,
    );
    expect(ms).toBe(2 * DAY_MS);
  });

  it('пауза «Нужны данные» сдвигает срок на прошедшее рабочее время', () => {
    const due = at('2026-11-24T15:00:00+05:00');
    const paused = at('2026-11-23T10:00:00+05:00');
    const resumed = at('2026-11-26T10:00:00+05:00'); // пн 10:00 → чт 10:00 = 3 рабочих дня
    const shift = businessMsBetween(paused, resumed, TZ, workdays);
    expect(shift).toBe(3 * DAY_MS);
    expect(addBusinessMs(due, shift, TZ, workdays).toISOString()).toBe(
      at('2026-11-27T15:00:00+05:00').toISOString(),
    );
  });
});
