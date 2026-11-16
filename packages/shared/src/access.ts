import type { PermissionCode } from './permissions.js';
import type { RoleCode } from './roles.js';

/** Уровень области действия назначения доступа: Сеть → Организация → Филиал. */
export const SCOPE_TYPES = ['NETWORK', 'ORGANIZATION', 'BRANCH'] as const;
export type ScopeType = (typeof SCOPE_TYPES)[number];

export const ORGANIZATION_TYPES = ['OWN', 'FRANCHISE'] as const;
export type OrganizationType = (typeof ORGANIZATION_TYPES)[number];

export interface AccessAssignmentView {
  id: string;
  role: { code: RoleCode | string; name: string };
  scopeType: ScopeType;
  organization: { id: string; name: string; type: OrganizationType } | null;
  branch: { id: string; name: string } | null;
  validFrom: string;
  validTo: string | null;
}

export interface RoleView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: PermissionCode[];
}
