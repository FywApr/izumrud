import { describe, expect, it } from 'vitest';
import { reconstructCoachHistory } from './coach-history-backfill.js';

const created = new Date('2027-01-10T05:00:00Z');
describe('reconstructCoachHistory', () => {
  it('нет событий → один интервал текущего тренера', () => {
    const r = reconstructCoachHistory({ currentCoachId: 'B', createdAt: created, events: [] });
    expect(r).toEqual([
      expect.objectContaining({
        coachId: 'B',
        from: '2027-01-10',
        to: null,
        source: 'BACKFILL_CURRENT',
        uncertain: false,
      }),
    ]);
  });
  it('согласованная цепочка → интервалы без пересечений', () => {
    const r = reconstructCoachHistory({
      currentCoachId: 'C',
      createdAt: created,
      events: [
        { at: new Date('2027-03-15T10:00:00Z'), from: 'A', to: 'B' },
        { at: new Date('2027-05-01T10:00:00Z'), from: 'B', to: 'C' },
      ],
    });
    expect(r.map((x) => [x.coachId, x.from, x.to])).toEqual([
      ['A', '2027-01-10', '2027-03-14'],
      ['B', '2027-03-15', '2027-04-30'],
      ['C', '2027-05-01', null],
    ]);
  });
  it('цепочка не сходится с текущим тренером → недостоверно', () => {
    const r = reconstructCoachHistory({
      currentCoachId: 'Z',
      createdAt: created,
      events: [{ at: new Date('2027-03-15T10:00:00Z'), from: 'A', to: 'B' }],
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ source: 'BACKFILL_UNCERTAIN', uncertain: true, coachId: 'Z' });
  });
  it('расхождение с аудитом → недостоверно', () => {
    const r = reconstructCoachHistory({
      currentCoachId: 'B',
      createdAt: created,
      events: [],
      auditCoachChanges: 1,
    });
    expect(r[0]!.uncertain).toBe(true);
  });
  it('смена в день создания не даёт интервал нулевой длины', () => {
    const r = reconstructCoachHistory({
      currentCoachId: 'B',
      createdAt: created,
      events: [{ at: new Date('2027-01-10T09:00:00Z'), from: 'A', to: 'B' }],
    });
    expect(r.map((x) => [x.coachId, x.from, x.to])).toEqual([['B', '2027-01-10', null]]);
  });
});
