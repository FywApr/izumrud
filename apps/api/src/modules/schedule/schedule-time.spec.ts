import { describe, expect, it } from 'vitest';
import { rosterOf, type ConditionRow } from './roster.service.js';
import {
  attendanceDueAt,
  checkAvailability,
  displayStatus,
  feedbackIndicator,
  instantOf,
  isoDayOfWeek,
  overlaps,
  planLessons,
  type TemplateSlot,
} from './schedule-time.js';
import { ageCategory, trialMetrics, type TrialFact } from './trial-metrics.js';

const TZ = 'Asia/Almaty';

const slot = (over: Partial<TemplateSlot> = {}): TemplateSlot => ({
  id: 's1',
  groupId: 'g1',
  branchId: 'b1',
  hallId: 'h1',
  coachId: 'c1',
  dayOfWeek: 1,
  startMinute: 16 * 60,
  endMinute: 17 * 60 + 30,
  effectiveFrom: '2026-11-01',
  effectiveTo: null,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  ...over,
});

describe('интервалы и время (ТЗ 2.1.22)', () => {
  it('полуоткрытые интервалы: соседние занятия не конфликтуют', () => {
    expect(overlaps(960, 1050, 1050, 1140)).toBe(false);
    expect(overlaps(960, 1050, 1049, 1140)).toBe(true);
    expect(overlaps(960, 1050, 900, 961)).toBe(true);
  });

  it('момент занятия считается в зоне филиала', () => {
    expect(instantOf('2026-12-07', 16 * 60, TZ).toISOString()).toBe('2026-12-07T11:00:00.000Z');
    expect(isoDayOfWeek('2026-12-07')).toBe(1);
    expect(isoDayOfWeek('2026-12-06')).toBe(7);
  });

  it('график зала: внутри / вне / не задан (не «круглосуточно»)', () => {
    const av = [
      {
        dayOfWeek: 1,
        intervals: [
          { from: '09:00', to: '13:00' },
          { from: '15:00', to: '21:00' },
        ],
      },
    ];
    expect(checkAvailability(av, 1, 16 * 60, 17 * 60).status).toBe('INSIDE');
    expect(checkAvailability(av, 1, 12 * 60, 14 * 60).status).toBe('OUTSIDE');
    expect(checkAvailability(av, 2, 16 * 60, 17 * 60).status).toBe('OUTSIDE');
    expect(checkAvailability(null, 1, 16 * 60, 17 * 60).status).toBe('UNKNOWN');
  });
});

describe('регулярный шаблон → занятия (ТЗ 2.1.20)', () => {
  const floor = new Date('2026-11-01T00:00:00Z');

  it('формирует занятия только по дням версии шаблона в периоде', () => {
    const lessons = planLessons([slot()], '2026-12-01', '2026-12-14', TZ, floor);
    expect(lessons.map((l) => l.date)).toEqual(['2026-12-07', '2026-12-14']);
    expect(lessons[0]!.startsAt.toISOString()).toBe('2026-12-07T11:00:00.000Z');
  });

  it('новая версия шаблона: старая — до даты изменения, новая — после', () => {
    const old = slot({ effectiveTo: '2026-12-08' });
    const next = slot({
      id: 's2',
      startMinute: 17 * 60,
      endMinute: 18 * 60,
      effectiveFrom: '2026-12-09',
    });
    const lessons = planLessons([old, next], '2026-12-01', '2026-12-21', TZ, floor);
    expect(lessons.map((l) => `${l.slotId}:${l.date}`)).toEqual([
      's1:2026-12-07',
      's2:2026-12-14',
      's2:2026-12-21',
    ]);
  });

  it('прошлое задним числом не формируется', () => {
    const lessons = planLessons(
      [slot()],
      '2026-12-01',
      '2026-12-14',
      TZ,
      new Date('2026-12-07T12:00:00Z'),
    );
    expect(lessons.map((l) => l.date)).toEqual(['2026-12-14']);
  });
});

describe('статусы и сроки', () => {
  it('«Проведено» — только при полной отметке ожидаемых детей (ADR-088)', () => {
    const end = new Date('2026-12-07T12:30:00Z');
    const after = new Date('2026-12-07T13:00:00Z');
    expect(displayStatus('SCHEDULED', end, new Date('2026-12-07T12:00:00Z'))).toBe('SCHEDULED');
    expect(displayStatus('CANCELLED', end, new Date('2026-12-08T00:00:00Z'))).toBe('CANCELLED');
    expect(displayStatus('HOLIDAY', end, after, { marked: 0, expected: 0 })).toBe('HOLIDAY');
    // 5 из 5 — проведено; 0 из 5 и 3 из 5 — ждёт отметки; 0 из 0 — не «Проведено».
    expect(displayStatus('SCHEDULED', end, after, { marked: 5, expected: 5 })).toBe('HELD');
    expect(displayStatus('SCHEDULED', end, after, { marked: 0, expected: 5 })).toBe(
      'AWAITING_MARKS',
    );
    expect(displayStatus('SCHEDULED', end, after, { marked: 3, expected: 5 })).toBe(
      'AWAITING_MARKS',
    );
    expect(displayStatus('SCHEDULED', end, after, { marked: 0, expected: 0 })).toBe('NO_ROSTER');
    // Счётчики не получены — факт проведения не подтверждён.
    expect(displayStatus('SCHEDULED', end, after)).toBe('AWAITING_MARKS');
  });

  it('индикатор обратной связи: прочерк, галочка, просрочено через 24 ч', () => {
    const end = new Date('2026-12-07T12:00:00Z');
    expect(feedbackIndicator(false, end, 24, new Date('2026-12-08T11:00:00Z'))).toBe('NONE');
    expect(feedbackIndicator(false, end, 24, new Date('2026-12-08T12:00:00Z'))).toBe('OVERDUE');
    expect(feedbackIndicator(true, end, 24, new Date('2026-12-09T12:00:00Z'))).toBe('FILLED');
  });

  it('«конец дня» посещаемости — в зоне филиала', () => {
    expect(attendanceDueAt('2026-12-07', '23:59', TZ).toISOString()).toBe(
      '2026-12-07T19:00:00.000Z',
    );
  });
});

describe('список детей занятия (ТЗ 2.1.21, 2.1.24)', () => {
  const lesson = {
    id: 'l1',
    kind: 'REGULAR',
    groupId: 'g1',
    childId: null,
    slotId: 's1',
    date: new Date('2026-12-07T00:00:00Z'),
    originLessonId: null,
  };
  const cond = (over: Partial<ConditionRow>): ConditionRow => ({
    serviceId: 'svc1',
    groupId: 'g1',
    validFrom: '2026-11-01',
    validTo: null,
    slotIds: ['s1'],
    service: { childId: 'child1', startDate: '2026-11-01', endedOn: null },
    ...over,
  });

  it('ребёнок с двумя услугами в группе — одна строка', () => {
    const roster = rosterOf(
      lesson,
      { slotId: 's1', date: '2026-12-07' },
      [cond({}), cond({ serviceId: 'svc2' })],
      [],
    );
    expect(roster).toHaveLength(1);
    expect(roster[0]!.serviceIds).toEqual(['svc1', 'svc2']);
  });

  it('до начала и после окончания услуги ребёнка в табеле нет; учитываются выбранные дни', () => {
    const roster = rosterOf(
      lesson,
      { slotId: 's1', date: '2026-12-07' },
      [
        cond({ service: { childId: 'future', startDate: '2026-12-08', endedOn: null } }),
        cond({ service: { childId: 'ended', startDate: '2026-11-01', endedOn: '2026-12-06' } }),
        cond({
          slotIds: ['s2'],
          service: { childId: 'otherDay', startDate: '2026-11-01', endedOn: null },
        }),
        cond({
          validTo: '2026-12-06',
          service: { childId: 'transferred', startDate: '2026-11-01', endedOn: null },
        }),
        cond({ service: { childId: 'ok', startDate: '2026-11-01', endedOn: null } }),
      ],
      [],
    );
    expect(roster.map((r) => r.childId)).toEqual(['ok']);
  });

  it('пробный ребёнок добавляется из записи', () => {
    const roster = rosterOf(
      lesson,
      { slotId: 's1', date: '2026-12-07' },
      [cond({})],
      [{ id: 'tb1', childId: 'trialKid' }],
    );
    expect(roster.find((r) => r.childId === 'trialKid')).toMatchObject({
      source: 'TRIAL',
      trialBookingId: 'tb1',
    });
  });
});

describe('аналитика пробных (ТЗ 2.1.27)', () => {
  const fact = (over: Partial<TrialFact>): TrialFact => ({
    bookingId: 'b',
    childId: 'c1',
    lessonId: 'l1',
    status: 'ATTENDED',
    lessonDate: '2026-12-01',
    lessonHeld: true,
    ...over,
  });

  it('записи, дети и занятия считаются раздельно; повторное пробное — один ребёнок', () => {
    const m = trialMetrics(
      [
        fact({ bookingId: 'b1' }),
        fact({ bookingId: 'b2', lessonId: 'l2', lessonDate: '2026-12-05' }),
        fact({ bookingId: 'b3', childId: 'c2', lessonId: 'l1', status: 'NO_SHOW' }),
        fact({ bookingId: 'b4', childId: 'c3', status: 'CANCELLED' }),
      ],
      new Map([['c1', ['2026-12-03']]]),
      30,
    );
    expect(m).toMatchObject({
      bookings: 3,
      bookedChildren: 2,
      heldLessons: 2,
      attended: 2,
      noShow: 1,
      firstSales: 1,
      conversion: 100,
    });
  });

  it('продажа до пробного и вне окна не засчитывается; без посещений — «нет данных»', () => {
    const m = trialMetrics([fact({})], new Map([['c1', ['2026-11-20', '2027-02-01']]]), 30);
    expect(m.firstSales).toBe(0);
    expect(m.conversion).toBe(0);
    expect(trialMetrics([fact({ status: 'NO_SHOW' })], new Map(), 30).conversion).toBeNull();
  });

  it('возрастная категория на дату пробного', () => {
    expect(ageCategory('2020-12-08', '2026-12-07')).toBe('до 6 лет');
    expect(ageCategory('2018-01-01', '2026-12-07')).toBe('6–8 лет');
  });
});
