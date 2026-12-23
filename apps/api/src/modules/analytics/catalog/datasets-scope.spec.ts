import { PERMISSIONS } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { AccessContext } from '../../access-control/access-context.js';
import { organizationOnlyScopeAll } from './datasets.js';

const P = PERMISSIONS;
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const FOT = [P.PAYROLL_READ, P.ANALYTICS_FOT_READ];

describe('organizationOnlyScopeAll (ФОТ: пересечение областей прав)', () => {
  it('payroll.read в A и B, analytics.fot.read только в B → только B', () => {
    const ctx = new AccessContext('u', [
      { permission: P.PAYROLL_READ, scope: { type: 'ORGANIZATION', organizationId: A } },
      { permission: P.PAYROLL_READ, scope: { type: 'ORGANIZATION', organizationId: B } },
      { permission: P.ANALYTICS_FOT_READ, scope: { type: 'ORGANIZATION', organizationId: B } },
    ]);
    const sql = organizationOnlyScopeAll(ctx, FOT, 'ps')!;
    expect(sql.sql).toContain(' AND ');
    expect(sql.values).toEqual([A, B, B]);
  });
  it('нет одного из прав → null; сеть по обоим правам → TRUE', () => {
    const only = new AccessContext('u', [
      { permission: P.PAYROLL_READ, scope: { type: 'NETWORK' } },
    ]);
    expect(organizationOnlyScopeAll(only, FOT, 'ps')).toBeNull();
    const net = new AccessContext('u', [
      { permission: P.PAYROLL_READ, scope: { type: 'NETWORK' } },
      { permission: P.ANALYTICS_FOT_READ, scope: { type: 'NETWORK' } },
    ]);
    expect(organizationOnlyScopeAll(net, FOT, 'ps')?.sql).not.toContain('organization_id');
  });
});
