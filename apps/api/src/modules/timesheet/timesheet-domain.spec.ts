import { describe, expect, it } from 'vitest';
import { durationMinutes, eachDate, isoWeekday, plannedOn } from './timesheet-domain.js';

const S = [
  {
    validFrom: '2026-01-01',
    validTo: '2026-06-30',
    weeklyPattern: [{ dayOfWeek: 1, intervals: [{ from: '09:00', to: '18:00' }] }],
  },
  {
    validFrom: '2026-07-01',
    validTo: null,
    weeklyPattern: [
      {
        dayOfWeek: 1,
        intervals: [
          { from: '10:00', to: '14:00' },
          { from: '15:00', to: '17:30' },
        ],
      },
    ],
  },
];

describe('timesheet-domain', () => {
  it('ISO-день недели', () => {
    expect(isoWeekday('2026-12-14')).toBe(1);
    expect(isoWeekday('2026-12-20')).toBe(7);
  });
  it('план по графику, действующему на дату; нет графика — null', () => {
    expect(plannedOn(S, '2026-03-02')?.minutes).toBe(540);
    expect(plannedOn(S, '2026-12-14')?.minutes).toBe(390);
    expect(plannedOn(S, '2026-12-15')?.minutes).toBe(0);
    expect(plannedOn(S, '2025-12-15')).toBeNull();
    expect(plannedOn([], '2026-12-14')).toBeNull();
  });
  it('диапазон дат и длительность', () => {
    expect(eachDate('2026-12-30', '2027-01-02')).toHaveLength(4);
    expect(
      durationMinutes(new Date('2026-12-14T04:00:00Z'), new Date('2026-12-14T13:30:30Z')),
    ).toBe(570);
    expect(durationMinutes(new Date(), null)).toBeNull();
  });
});
