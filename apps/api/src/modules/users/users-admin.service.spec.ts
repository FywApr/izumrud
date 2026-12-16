import { describe, expect, it } from 'vitest';
import { PASSWORD_MIN_LENGTH } from '../auth/password.service.js';
import { SystemAdminGuardService } from '../access-control/system-admin-guard.service.js';
import { generateTemporaryPassword } from './users-admin.service.js';

describe('generateTemporaryPassword', () => {
  it('не короче минимальной политики, без неоднозначных символов и уникален', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const value = generateTemporaryPassword();
      expect(value.length).toBeGreaterThanOrEqual(PASSWORD_MIN_LENGTH);
      expect(value).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
      seen.add(value);
    }
    expect(seen.size).toBe(200);
  });
});

describe('SystemAdminGuardService.isActiveSystemAdminAssignment', () => {
  const guard = new SystemAdminGuardService();
  const now = new Date('2026-12-10T10:00:00Z');
  const base = {
    roleCode: 'system_admin',
    scopeType: 'NETWORK',
    validFrom: new Date('2026-01-01T00:00:00Z'),
    validTo: null,
  };
  it('учитывает роль, область, период и статус пользователя', () => {
    expect(guard.isActiveSystemAdminAssignment(base, 'ACTIVE', now)).toBe(true);
    expect(guard.isActiveSystemAdminAssignment(base, 'BLOCKED', now)).toBe(false);
    expect(guard.isActiveSystemAdminAssignment({ ...base, roleCode: 'coach' }, 'ACTIVE', now)).toBe(
      false,
    );
    expect(
      guard.isActiveSystemAdminAssignment({ ...base, scopeType: 'ORGANIZATION' }, 'ACTIVE', now),
    ).toBe(false);
    expect(
      guard.isActiveSystemAdminAssignment(
        { ...base, validTo: new Date('2026-06-01T00:00:00Z') },
        'ACTIVE',
        now,
      ),
    ).toBe(false);
    expect(
      guard.isActiveSystemAdminAssignment(
        { ...base, validFrom: new Date('2027-01-01T00:00:00Z') },
        'ACTIVE',
        now,
      ),
    ).toBe(false);
  });
});
