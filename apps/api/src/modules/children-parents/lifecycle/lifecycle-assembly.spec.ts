import { LIFECYCLE_EVENT_TYPES, PERMISSIONS, type LifecycleEvent } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import {
  aggregateAttendance,
  compareLeaveReasons,
  LIFECYCLE_TYPE_PERMISSION,
  paginateEvents,
  type MarkFact,
} from './lifecycle-assembly.js';

const mark = (date: string, hour: number, status: MarkFact['status']): MarkFact => ({
  date,
  startsAt: new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`),
  status,
});

describe('aggregateAttendance', () => {
  it('считает по месяцам; пропуск — только ABSENT; болезнь/«не допущен» без разбивки', () => {
    const rows = aggregateAttendance([
      mark('2026-10-01', 10, 'PRESENT'),
      mark('2026-10-03', 10, 'ABSENT'),
      mark('2026-10-05', 10, 'SICK'),
      mark('2026-10-07', 10, 'NOT_ADMITTED'),
      mark('2026-10-09', 10, 'VACATION'),
      mark('2026-11-02', 10, 'PRESENT'),
    ]);
    expect(rows).toEqual([
      {
        month: '2026-10-01',
        present: 1,
        missed: 1,
        vacation: 1,
        otherAbsences: 2,
        longestMissedStreak: 1,
      },
      {
        month: '2026-11-01',
        present: 1,
        missed: 0,
        vacation: 0,
        otherAbsences: 0,
        longestMissedStreak: 0,
      },
    ]);
    expect(Object.keys(rows[0]!)).not.toContain('sick');
  });

  it('серия пропусков прерывается болезнью/отпуском и относится к месяцу начала', () => {
    const rows = aggregateAttendance([
      mark('2026-10-28', 10, 'ABSENT'),
      mark('2026-10-30', 10, 'ABSENT'),
      mark('2026-11-02', 10, 'ABSENT'),
      mark('2026-11-04', 10, 'SICK'),
      mark('2026-11-06', 10, 'ABSENT'),
      mark('2026-11-08', 10, 'ABSENT'),
    ]);
    expect(rows.map((r) => [r.month, r.missed, r.longestMissedStreak])).toEqual([
      ['2026-10-01', 2, 3],
      ['2026-11-01', 3, 2],
    ]);
  });

  it('порядок входа не важен (сортировка по времени занятия)', () => {
    const a = [mark('2026-10-01', 9, 'ABSENT'), mark('2026-10-01', 18, 'ABSENT')];
    expect(aggregateAttendance([...a].reverse())[0]!.longestMissedStreak).toBe(2);
  });
});

describe('compareLeaveReasons', () => {
  it('расхождение только при двух пунктах справочника', () => {
    expect(compareLeaveReasons('a', 'b')).toBe(true);
    expect(compareLeaveReasons('a', 'a')).toBe(false);
    expect(compareLeaveReasons('a', null)).toBeNull();
    expect(compareLeaveReasons(null, 'a')).toBeNull();
    expect(compareLeaveReasons(undefined, undefined)).toBeNull();
  });
});

describe('LIFECYCLE_TYPE_PERMISSION', () => {
  it('каждому типу события назначено право', () => {
    for (const t of LIFECYCLE_EVENT_TYPES) expect(LIFECYCLE_TYPE_PERMISSION[t]).toBeTruthy();
  });
  it('медицинские права и права ИИН не используются', () => {
    const used = new Set(Object.values(LIFECYCLE_TYPE_PERMISSION));
    expect(used.has(PERMISSIONS.CHILDREN_IIN_READ)).toBe(false);
    expect(used.has(PERMISSIONS.DOCUMENTS_MEDICAL_READ)).toBe(false);
  });
});

describe('paginateEvents', () => {
  const ev = (id: string, at: string): LifecycleEvent => ({
    id,
    type: 'CONTACT',
    at,
    date: null,
    actor: null,
    branch: null,
    source: { table: 'child_contacts', id },
    data: { type: 'CALL', result: 'r' },
  });
  const events = [
    ev('c', '2026-03-01T00:00:00.000Z'),
    ev('a', '2026-01-01T00:00:00.000Z'),
    ev('b', '2026-02-01T00:00:00.000Z'),
  ];

  it('сортирует по времени и режет страницу', () => {
    const asc = paginateEvents(events, 'asc', 1, 2);
    expect(asc.items.map((e) => e.id)).toEqual(['a', 'b']);
    expect(asc.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    expect(paginateEvents(events, 'desc', 1, 2).items.map((e) => e.id)).toEqual(['c', 'b']);
    expect(paginateEvents(events, 'asc', 2, 2).items.map((e) => e.id)).toEqual(['c']);
  });
});
