import { describe, expect, it } from 'vitest';
import { AccessContext } from './access-context.js';

const ORG_A = 'org-a';
const ORG_B = 'org-b';
const BRANCH_A1 = 'branch-a1';
const BRANCH_A2 = 'branch-a2';
const BRANCH_B1 = 'branch-b1';

describe('AccessContext', () => {
  it('без назначений доступа нет', () => {
    const ctx = new AccessContext('u', []);
    expect(ctx.has('audit.read')).toBe(false);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A })).toBe(false);
    expect(ctx.scopeFilter('audit.read')).toEqual({ kind: 'none' });
  });

  it('NETWORK даёт доступ ко всем ресурсам, включая уровень сети', () => {
    const ctx = new AccessContext('u', [{ permission: 'audit.read', scope: { type: 'NETWORK' } }]);
    expect(ctx.canAccess('audit.read', {})).toBe(true);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_B, branchId: BRANCH_B1 })).toBe(true);
    expect(ctx.scopeFilter('audit.read')).toEqual({ kind: 'all' });
  });

  it('ORGANIZATION покрывает все филиалы своей организации и только их', () => {
    const ctx = new AccessContext('u', [
      { permission: 'audit.read', scope: { type: 'ORGANIZATION', organizationId: ORG_A } },
    ]);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A })).toBe(true);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A, branchId: BRANCH_A2 })).toBe(true);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_B, branchId: BRANCH_B1 })).toBe(false);
    expect(ctx.canAccess('audit.read', {})).toBe(false);
  });

  it('BRANCH даёт доступ только к своему филиалу, но не к уровню организации', () => {
    const ctx = new AccessContext('u', [
      {
        permission: 'audit.read',
        scope: { type: 'BRANCH', organizationId: ORG_A, branchId: BRANCH_A1 },
      },
    ]);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A, branchId: BRANCH_A1 })).toBe(true);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A, branchId: BRANCH_A2 })).toBe(false);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A })).toBe(false);
    expect(ctx.scopeFilter('audit.read')).toEqual({
      kind: 'scoped',
      organizationIds: [],
      branchIds: [BRANCH_A1],
    });
  });

  it('роль без разрешения не даёт доступа даже при подходящей области', () => {
    const ctx = new AccessContext('u', [{ permission: 'files.read', scope: { type: 'NETWORK' } }]);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_A })).toBe(false);
    expect(ctx.has('audit.read')).toBe(false);
  });

  it('ресурс филиала без организации отклоняется (ошибка вызывающего кода)', () => {
    const ctx = new AccessContext('u', [
      {
        permission: 'audit.read',
        scope: { type: 'BRANCH', organizationId: ORG_A, branchId: BRANCH_A1 },
      },
    ]);
    expect(ctx.canAccess('audit.read', { branchId: BRANCH_A1 })).toBe(false);
  });

  it('филиал чужой организации с совпадающим id не проходит проверку', () => {
    const ctx = new AccessContext('u', [
      {
        permission: 'audit.read',
        scope: { type: 'BRANCH', organizationId: ORG_A, branchId: BRANCH_A1 },
      },
    ]);
    expect(ctx.canAccess('audit.read', { organizationId: ORG_B, branchId: BRANCH_A1 })).toBe(false);
  });

  it('несколько назначений объединяются', () => {
    const ctx = new AccessContext('u', [
      { permission: 'audit.read', scope: { type: 'ORGANIZATION', organizationId: ORG_B } },
      {
        permission: 'audit.read',
        scope: { type: 'BRANCH', organizationId: ORG_A, branchId: BRANCH_A1 },
      },
    ]);
    expect(ctx.scopeFilter('audit.read')).toEqual({
      kind: 'scoped',
      organizationIds: [ORG_B],
      branchIds: [BRANCH_A1],
    });
    expect(ctx.permissions).toEqual(['audit.read']);
  });
});
