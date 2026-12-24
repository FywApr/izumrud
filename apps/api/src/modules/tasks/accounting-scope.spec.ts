import { describe, expect, it } from 'vitest';
import { activeAssignmentCoachIds, myServiceWhere } from './accounting-scope.js';

const d = (s: string) => new Date(s);

describe('accounting-scope (У1)', () => {
  const rows = [
    { coachId: 'c1', validFrom: d('2026-01-01'), validTo: null },
    { coachId: 'c2', validFrom: d('2026-01-01'), validTo: d('2026-06-01') },
    { coachId: 'c3', validFrom: d('2027-01-01'), validTo: null },
    { coachId: 'c1', validFrom: d('2026-03-01'), validTo: null },
  ];
  it('действующие закрепления: закрытые и будущие не входят, дубли схлопываются', () => {
    expect(activeAssignmentCoachIds(rows, d('2026-12-20')).sort()).toEqual(['c1']);
  });
  it('на дату внутри окна закрытое закрепление действует (история valid_to)', () => {
    expect(activeAssignmentCoachIds(rows, d('2026-05-01')).sort()).toEqual(['c1', 'c2']);
  });
  it('тренер без закрепления не попадает; нет закреплений — пусто', () => {
    expect(activeAssignmentCoachIds([], d('2026-12-20'))).toEqual([]);
    expect(activeAssignmentCoachIds(rows, d('2026-12-20'))).not.toContain('c3');
  });
  it('фильтр услуг: тренер услуги, иначе тренер группы', () => {
    expect(myServiceWhere(['c1'], { activeOnly: true })).toEqual({
      status: 'ACTIVE',
      OR: [{ coachId: { in: ['c1'] } }, { coachId: null, group: { coachId: { in: ['c1'] } } }],
    });
  });
});
