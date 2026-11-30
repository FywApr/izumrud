import { describe, expect, it } from 'vitest';
import {
  branchLoad,
  groupFill,
  hallHours,
  loadOf,
  toHours,
  type CapacityHall,
} from './capacity.js';

const hall = (p: Partial<CapacityHall> = {}): CapacityHall => ({
  id: 'h1',
  usedFrom: '2026-01-01',
  usedTo: null,
  createdOn: '2026-01-01',
  availability: [1, 2, 3, 4, 5].map((d) => ({
    dayOfWeek: d,
    intervals: [{ from: '09:00', to: '21:00' }],
  })),
  ...p,
});
const slot = (
  dayOfWeek: number,
  extra: Partial<{ createdOn: string; archivedOn: string }> = {},
) => ({
  hallId: 'h1',
  dayOfWeek,
  startMinute: 17 * 60,
  endMinute: 18 * 60,
  createdOn: '2026-01-01',
  archivedOn: null,
  ...extra,
});

// Неделя 2026-11-23 (пн) … 2026-11-29 (вс).
const WEEK = ['2026-11-23', '2026-11-29'] as const;

describe('производственная мощность (ТЗ 2.1.16)', () => {
  it('доступные часы — из графика зала, занятые — из расписания групп', () => {
    const h = hallHours(hall(), [slot(1), slot(3), slot(5)], ...WEEK);
    expect(toHours(h.availableMinutes!)).toBe(60); // 5 дней × 12 ч
    expect(toHours(h.occupiedMinutes)).toBe(3);
    expect(loadOf(h.availableMinutes, h.occupiedMinutes)).toEqual({
      status: 'AVAILABLE',
      percent: 5,
    });
  });

  it('без графика доступные часы не выдумываются — «Нет данных»', () => {
    const h = hallHours(hall({ availability: null }), [slot(1)], ...WEEK);
    expect(h.availableMinutes).toBeNull();
    expect(h.occupiedMinutes).toBe(60);
    expect(loadOf(h.availableMinutes, h.occupiedMinutes).status).toBe('NO_DATA');
  });

  it('нулевая доступность — «Нет доступного времени»', () => {
    const h = hallHours(hall({ availability: [] }), [], ...WEEK);
    expect(h.availableMinutes).toBe(0);
    expect(loadOf(h.availableMinutes, 0)).toEqual({ status: 'NO_AVAILABLE_TIME' });
  });

  it('новый зал считается с даты начала использования; закрытый — до даты окончания', () => {
    expect(hallHours(hall({ usedFrom: '2026-11-26' }), [], ...WEEK).availableMinutes).toBe(2 * 720);
    expect(hallHours(hall({ usedTo: '2026-11-24' }), [], ...WEEK).availableMinutes).toBe(2 * 720);
  });

  it('архивный слот расписания не занимает зал после даты архивации', () => {
    const h = hallHours(hall(), [slot(1), slot(3, { archivedOn: '2026-11-25' })], ...WEEK);
    expect(h.occupiedMinutes).toBe(60);
  });

  it('сводная загрузка — только по залам с графиком', () => {
    const a = hallHours(hall(), [slot(1)], ...WEEK);
    const b = hallHours(
      hall({ id: 'h2', availability: null }),
      [{ ...slot(2), hallId: 'h2' }],
      ...WEEK,
    );
    const total = branchLoad([a, b]);
    expect(total.availableMinutes).toBe(3600);
    expect(total.occupiedMinutes).toBe(120);
    expect(total.load).toEqual({ status: 'AVAILABLE', percent: 1.7 });
    expect(branchLoad([b]).load.status).toBe('NO_DATA');
  });

  it('заполнение групп: записи и свободные места (без отрицательных)', () => {
    expect(
      groupFill([
        { capacity: 23, enrolled: 20 },
        { capacity: 10, enrolled: 12 },
      ]),
    ).toEqual({ count: 2, capacity: 33, enrollments: 32, freePlaces: 3 });
  });

  it('несколько интервалов доступности в день суммируются; перерыв не считается доступным', () => {
    const split = hall({
      availability: [
        {
          dayOfWeek: 1,
          intervals: [
            { from: '09:00', to: '12:00' },
            { from: '16:00', to: '21:00' },
          ],
        },
        { dayOfWeek: 6, intervals: [{ from: '10:00', to: '14:00' }] },
      ],
    });
    const h = hallHours(split, [slot(1), slot(6)], ...WEEK);
    expect(toHours(h.availableMinutes!)).toBe(12); // пн 3 + 5, сб 4
    expect(toHours(h.occupiedMinutes)).toBe(2);
    expect(loadOf(h.availableMinutes, h.occupiedMinutes)).toEqual({
      status: 'AVAILABLE',
      percent: 16.7,
    });
  });
});
