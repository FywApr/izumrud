import { describe, expect, it } from 'vitest';
import {
  ALWAYS_ON_MODULES,
  FEATURE_CATALOG,
  featureOfPermission,
  isPermissionEnabledByFeatures,
} from './features.js';
import { PERMISSION_CATALOG, PERMISSIONS } from './permissions.js';

describe('FEATURE_CATALOG', () => {
  it('каждый модуль разрешений — ядро либо ровно одна функция (новый модуль не «открыт по умолчанию»)', () => {
    const owners = new Map<string, number>();
    for (const f of FEATURE_CATALOG)
      for (const m of f.modules) owners.set(m, (owners.get(m) ?? 0) + 1);
    for (const module of new Set(PERMISSION_CATALOG.map((p) => p.module))) {
      const core = ALWAYS_ON_MODULES.includes(module);
      const count = owners.get(module) ?? 0;
      expect(core ? count : count, `module ${module}`).toBe(core ? 0 : 1);
    }
  });

  it('разрешения ядра доступны без функций; опциональные — только при включённой функции', () => {
    const none = new Set<string>();
    expect(isPermissionEnabledByFeatures(PERMISSIONS.FRANCHISE_READ, none)).toBe(true);
    expect(isPermissionEnabledByFeatures(PERMISSIONS.TASKS_READ, none)).toBe(true);
    expect(isPermissionEnabledByFeatures(PERMISSIONS.FINANCE_READ, none)).toBe(false);
    expect(isPermissionEnabledByFeatures(PERMISSIONS.FINANCE_READ, new Set(['finance']))).toBe(
      true,
    );
    expect(featureOfPermission(PERMISSIONS.CHILDREN_READ)).toBe('children');
  });
});
