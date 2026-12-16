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

// ---------------------------------------------------------------------------
// Учётные записи и доступы (план: docs/employees-payroll-delta.md, фаза B2)
// ---------------------------------------------------------------------------

export const USER_STATUSES = ['ACTIVE', 'BLOCKED'] as const;
export type UserAccountStatus = (typeof USER_STATUSES)[number];

/** Учётная запись без секретов (хэш пароля и токены никогда не возвращаются). */
export interface UserAccountView {
  id: string;
  email: string;
  fullName: string;
  status: UserAccountStatus;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  /** Пароль временный (задан администратором, пользователь его ещё не сменил). */
  passwordChangeRequired: boolean;
  employee: { id: string; fullName: string; organizationId: string } | null;
}

export interface EmployeeAccountView {
  employeeId: string;
  account: UserAccountView | null;
}

export interface CreateEmployeeAccountResult extends EmployeeAccountView {
  /** Показывается один раз в ответе на создание (и сброс пароля); не сохраняется и не попадает в журнал. */
  temporaryPassword: string | null;
}

/** Назначение доступа в истории (включая закрытые и будущие). */
export interface AccessAssignmentRecordView extends AccessAssignmentView {
  userId: string;
  /** Действует в момент запроса. */
  isActive: boolean;
  createdById: string | null;
  createdAt: string;
}

export interface AccessAssignmentListView {
  /** Только назначения в области исполнителя. */
  items: AccessAssignmentRecordView[];
  /** У пользователя есть назначения вне вашей области (их состав не раскрывается). */
  hasOutOfScope: boolean;
}

export interface ResetPasswordResult {
  account: UserAccountView;
  /** Показывается один раз; не сохраняется и не попадает в журнал. */
  temporaryPassword: string;
}
