import type { CapacityRankingRow } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { freeWindows } from '../../branches/capacity.js';
import { buildRecommendations, rankLargestReserve, rankLimitedGrowth } from './capacity-ranking.js';

const row = (p: Partial<CapacityRankingRow> & { name: string }): CapacityRankingRow => ({
  branchId: p.name,
  availableHours: 100,
  occupiedHours: 50,
  freeHours: 50,
  loadPercent: '50.0',
  groupCapacity: 20,
  groupEnrollments: 10,
  freePlaces: 10,
  hallsWithoutSchedule: [],
  analyticsPath: `/analytics/branches/${p.name}`,
  ...p,
});

describe('рейтинги мощности (ТЗ 2.5.5)', () => {
  const rows = [
    row({ name: 'A', freeHours: 10, loadPercent: '90.0', freePlaces: 2 }),
    row({ name: 'B', freeHours: 40, loadPercent: '60.0', freePlaces: 1 }),
    row({ name: 'C', freeHours: 40, loadPercent: '60.0', freePlaces: 9 }),
    row({ name: 'D', freeHours: null, loadPercent: null }),
  ];
  it('резерв: свободные часы ↓, затем свободные места ↓; без графика — вне рейтинга', () => {
    expect(rankLargestReserve(rows).map((r) => r.name)).toEqual(['C', 'B', 'A']);
  });
  it('рост ограничен: загрузка ↓; без порога флаг не выставляется', () => {
    const r = rankLimitedGrowth(rows, null);
    expect(r.map((x) => x.name)).toEqual(['A', 'B', 'C']);
    expect(r.every((x) => x.atOrAboveThreshold === null)).toBe(true);
  });
  it('явный порог пользователя помечает филиалы', () => {
    const r = rankLimitedGrowth(rows, 80);
    expect(r.map((x) => x.atOrAboveThreshold)).toEqual([true, false, false]);
  });
});

describe('свободные окна зала', () => {
  const availability = [
    { dayOfWeek: 1, intervals: [{ from: '09:00', to: '21:00' }] },
    { dayOfWeek: 2, intervals: [{ from: '09:00', to: '12:00' }] },
  ];
  it('график минус слоты расписания; короткие окна отбрасываются', () => {
    const w = freeWindows(
      availability,
      [
        { dayOfWeek: 1, startMinute: 10 * 60, endMinute: 11 * 60 },
        { dayOfWeek: 1, startMinute: 11 * 60 + 30, endMinute: 20 * 60 },
      ],
      60,
    );
    expect(w).toEqual([
      { dayOfWeek: 1, startMinute: 540, endMinute: 600 },
      { dayOfWeek: 1, startMinute: 1200, endMinute: 1260 },
      { dayOfWeek: 2, startMinute: 540, endMinute: 720 },
    ]);
  });
  it('график не задан — окон нет (не «весь день свободен»)', () => {
    expect(freeWindows(null, [], 30)).toEqual([]);
  });
});

describe('рекомендации — только измеримые факты', () => {
  it('окна, залы без графика, свободные места и превышение лимита', () => {
    const rec = buildRecommendations({
      branchId: 'b1',
      halls: [
        { id: 'h1', name: 'Большой', availabilityDefined: true },
        { id: 'h2', name: 'Малый', availabilityDefined: false },
      ],
      windows: [
        {
          hallId: 'h1',
          hallName: 'Большой',
          dayOfWeek: 1,
          startMinute: 540,
          endMinute: 600,
          minutes: 60,
        },
      ],
      groups: [
        { id: 'g1', name: 'Г1', capacity: 20, enrolled: 15 },
        { id: 'g2', name: 'Г2', capacity: 20, enrolled: 20 },
        { id: 'g3', name: 'Г3', capacity: 10, enrolled: 12 },
      ],
    });
    expect(rec.map((r) => r.code)).toEqual([
      'FREE_HALL_WINDOW',
      'HALL_SCHEDULE_MISSING',
      'GROUP_FREE_PLACES',
      'GROUP_OVER_LIMIT',
    ]);
    expect(rec[0]?.fact).toContain('пн 09:00–10:00');
    expect(rec[2]?.value).toBe(5);
    expect(rec[3]?.value).toBe(2);
  });
});
