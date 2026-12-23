import { PERMISSIONS } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import type { AccessGrant } from './access-context.js';
import { applyPackageGating } from './package-gating.js';

const FR = 'fr-org';
const grants: AccessGrant[] = [
  { permission: PERMISSIONS.FINANCE_READ, scope: { type: 'ORGANIZATION', organizationId: FR } },
  { permission: PERMISSIONS.CHILDREN_READ, scope: { type: 'ORGANIZATION', organizationId: FR } },
  {
    permission: PERMISSIONS.PAYROLL_READ,
    scope: { type: 'BRANCH', organizationId: FR, branchId: 'b1' },
  },
  { permission: PERMISSIONS.TASKS_READ, scope: { type: 'ORGANIZATION', organizationId: FR } },
  {
    permission: PERMISSIONS.FINANCE_READ,
    scope: { type: 'ORGANIZATION', organizationId: 'own-org' },
  },
  { permission: PERMISSIONS.PAYROLL_READ, scope: { type: 'NETWORK' } },
];

describe('applyPackageGating', () => {
  it('убирает разрешения выключенных функций только у организации-франчайзи', () => {
    const out = applyPackageGating(grants, new Map([[FR, new Set(['children'])]]));
    const key = (g: AccessGrant) => `${g.permission}@${g.scope.type}`;
    expect(out.map(key).sort()).toEqual(
      [
        `${PERMISSIONS.CHILDREN_READ}@ORGANIZATION`,
        `${PERMISSIONS.TASKS_READ}@ORGANIZATION`, // ядро
        `${PERMISSIONS.FINANCE_READ}@ORGANIZATION`, // own-org не затронут
        `${PERMISSIONS.PAYROLL_READ}@NETWORK`, // сеть не затронута
      ].sort(),
    );
  });

  it('пакет не назначен (пустое множество) — остаётся только ядро, fail-closed', () => {
    const out = applyPackageGating(grants, new Map([[FR, new Set<string>()]]));
    expect(
      out
        .filter(
          (g) =>
            g.scope.type !== 'NETWORK' &&
            'organizationId' in g.scope &&
            g.scope.organizationId === FR,
        )
        .map((g) => g.permission),
    ).toEqual([PERMISSIONS.TASKS_READ]);
  });

  it('без франчайзи-организаций гранты возвращаются как есть', () => {
    expect(applyPackageGating(grants, new Map())).toEqual(grants);
  });
});
