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

  // Модуль «Дети и родители» (ТЗ 2.1.1–2.1.6, 2.1.11)
  CHILDREN_READ: 'children.read',
  CHILDREN_CREATE: 'children.create',
  CHILDREN_UPDATE: 'children.update',
  CHILDREN_ARCHIVE: 'children.archive',
  CHILDREN_HISTORY_READ: 'children.history.read',
  CHILDREN_IIN_READ: 'children.iin.read',
  CHILDREN_IIN_SEARCH: 'children.iin.search',
  PARENTS_READ: 'parents.read',
  PARENTS_CREATE: 'parents.create',
  PARENTS_UPDATE: 'parents.update',
  PARENTS_CONTACTS_READ: 'parents.contacts.read',
  DOCUMENTS_READ: 'documents.read',
  DOCUMENTS_MEDICAL_READ: 'documents.medical.read',
  DOCUMENTS_UPLOAD: 'documents.upload',
  COMMUNICATIONS_MANAGE: 'communications.manage',
  PERSONAL_DATA_EXPORT: 'personal_data.export',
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

  {
    code: PERMISSIONS.CHILDREN_READ,
    module: 'children',
    description: 'Просмотр списка и карточек детей',
  },
  { code: PERMISSIONS.CHILDREN_CREATE, module: 'children', description: 'Добавление детей' },
  {
    code: PERMISSIONS.CHILDREN_UPDATE,
    module: 'children',
    description: 'Изменение данных ребёнка, статуса и связей с родителями',
  },
  {
    code: PERMISSIONS.CHILDREN_ARCHIVE,
    module: 'children',
    description: 'Перевод ребёнка в архив и восстановление',
  },
  {
    code: PERMISSIONS.CHILDREN_HISTORY_READ,
    module: 'children',
    description: 'Просмотр истории изменений детей и родителей',
  },
  {
    code: PERMISSIONS.CHILDREN_IIN_READ,
    module: 'children',
    description: 'Просмотр ИИН ребёнка (каждый просмотр журналируется)',
  },
  {
    code: PERMISSIONS.CHILDREN_IIN_SEARCH,
    module: 'children',
    description: 'Поиск ребёнка по ИИН',
  },
  {
    code: PERMISSIONS.PARENTS_READ,
    module: 'parents',
    description: 'Просмотр списка и карточек родителей',
  },
  { code: PERMISSIONS.PARENTS_CREATE, module: 'parents', description: 'Добавление родителей' },
  {
    code: PERMISSIONS.PARENTS_UPDATE,
    module: 'parents',
    description: 'Изменение данных родителей и согласий',
  },
  {
    code: PERMISSIONS.PARENTS_CONTACTS_READ,
    module: 'parents',
    description: 'Просмотр телефонов, WhatsApp и email родителей',
  },
  {
    code: PERMISSIONS.DOCUMENTS_READ,
    module: 'documents',
    description: 'Просмотр немедицинских документов',
  },
  {
    code: PERMISSIONS.DOCUMENTS_MEDICAL_READ,
    module: 'documents',
    description: 'Просмотр и загрузка медицинских документов',
  },
  {
    code: PERMISSIONS.DOCUMENTS_UPLOAD,
    module: 'documents',
    description: 'Загрузка и изменение документов',
  },
  {
    code: PERMISSIONS.COMMUNICATIONS_MANAGE,
    module: 'communications',
    description: 'Формирование выборок получателей для коммуникаций',
  },
  {
    code: PERMISSIONS.PERSONAL_DATA_EXPORT,
    module: 'personal_data',
    description: 'Экспорт персональных данных',
  },
];

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = PERMISSION_CATALOG.map(
  (p) => p.code,
);
