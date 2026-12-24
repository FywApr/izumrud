import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_CODES, PERMISSION_CATALOG, PERMISSIONS } from './permissions.js';
import { ACCOUNTING_ROLE_PERMISSIONS, ROLE_CODES, ROLE_LABELS, isRoleCode } from './roles.js';

describe('permission catalog', () => {
  it('содержит каждое разрешение ровно один раз', () => {
    expect(new Set(ALL_PERMISSION_CODES).size).toBe(PERMISSION_CATALOG.length);
    expect([...ALL_PERMISSION_CODES].sort()).toEqual(Object.values(PERMISSIONS).sort());
  });

  it('коды разрешений имеют формат module.action[.subaction]', () => {
    for (const code of ALL_PERMISSION_CODES) {
      expect(code).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    }
  });
});

describe('roles', () => {
  it('у каждой роли есть подпись', () => {
    for (const code of ROLE_CODES) {
      expect(ROLE_LABELS[code]).toBeTruthy();
    }
    expect(isRoleCode('coach')).toBe(true);
    expect(isRoleCode('root')).toBe(false);
  });
});

describe('роль «Отдел учёта» (Д1)', () => {
  it('все разрешения роли есть в каталоге; согласования перерасчётов и исправления отметок нет', () => {
    const catalog = new Set(PERMISSION_CATALOG.map((p) => p.code as string));
    for (const code of ACCOUNTING_ROLE_PERMISSIONS) expect(catalog.has(code), code).toBe(true);
    expect(ACCOUNTING_ROLE_PERMISSIONS).toContain('finance.recalc.request');
    expect(ACCOUNTING_ROLE_PERMISSIONS).not.toContain('finance.recalc.approve');
    expect(ACCOUNTING_ROLE_PERMISSIONS).not.toContain('finance.read');
    expect(ACCOUNTING_ROLE_PERMISSIONS).toContain('finance.charges.read');
    expect(ACCOUNTING_ROLE_PERMISSIONS).not.toContain('attendance.correct');
    expect(ROLE_CODES).toContain('accounting');
  });
});
