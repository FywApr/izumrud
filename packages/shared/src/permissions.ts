/**
 * Справочник разрешений. Коды стабильны и используются на сервере (guards) и
 * на клиенте (только для скрытия недоступных действий — не для защиты данных).
 *
 * Разрешения бизнес-модулей добавляются вместе с реализацией модулей после сверки с ТЗ.
 */
export const PERMISSIONS = {
  USERS_READ: 'users.read',
  USERS_MANAGE: 'users.manage',
  ACCESS_READ: 'access.read',
  ACCESS_MANAGE: 'access.manage',
  AUDIT_READ: 'audit.read',
  FILES_READ: 'files.read',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export interface PermissionDefinition {
  code: PermissionCode;
  module: string;
  description: string;
}

export const PERMISSION_CATALOG: readonly PermissionDefinition[] = [
  {
    code: PERMISSIONS.USERS_READ,
    module: 'users',
    description: 'Просмотр учётных записей сотрудников',
  },
  {
    code: PERMISSIONS.USERS_MANAGE,
    module: 'users',
    description: 'Создание и изменение учётных записей',
  },
  { code: PERMISSIONS.ACCESS_READ, module: 'access', description: 'Просмотр ролей и разрешений' },
  {
    code: PERMISSIONS.ACCESS_MANAGE,
    module: 'access',
    description: 'Назначение ролей и областей доступа',
  },
  {
    code: PERMISSIONS.AUDIT_READ,
    module: 'audit',
    description: 'Просмотр журнала аудита в своей области',
  },
  {
    code: PERMISSIONS.FILES_READ,
    module: 'files',
    description: 'Получение временных ссылок на файлы в своей области',
  },
];

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = PERMISSION_CATALOG.map(
  (p) => p.code,
);
