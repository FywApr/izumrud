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

  // Минимальные справочники «Группы и залы» для зачисления (ТЗ 2.1.18–2.1.20)
  GROUPS_READ: 'groups.read',
  GROUPS_MANAGE: 'groups.manage',

  // Тарифы (ТЗ 2.2.1, 2.2.2)
  TARIFFS_READ: 'tariffs.read',
  TARIFFS_MANAGE: 'tariffs.manage',

  // Модуль «Зачисление и услуги» (ТЗ 2.1.7–2.1.13)
  SERVICES_READ: 'services.read',
  SERVICES_ENROLL: 'services.enroll',
  SERVICES_CHANGE: 'services.change',
  SERVICES_CHANGE_APPROVE: 'services.change.approve',
  SERVICES_END: 'services.end',
  SERVICES_EXPEL: 'services.expel',
  SERVICES_TRANSFER: 'services.transfer',
  SERVICES_DISCOUNT_SPECIAL: 'services.discount.special',

  // Доработка «Дети и родители» (ТЗ 2.1.28–2.1.30, 2.4.2)
  MEDICAL_MANAGE: 'medical.manage',
  TASKS_READ: 'tasks.read',
  TASKS_CREATE: 'tasks.create',
  TASKS_PROCESS: 'tasks.process',
  TASKS_APPROVE: 'tasks.approve',
  TASKS_CONFIGURE: 'tasks.configure',
  DOCUMENTS_GENERATE: 'documents.generate',
  TEMPLATES_MANAGE: 'templates.manage',
  TEMPLATES_STAMP: 'templates.stamp',
  CHILDREN_RESPONSIBLE_ASSIGN: 'children.responsible.assign',
  CLIENT_WORK_MANAGE: 'client_work.manage',
  CLIENT_WORK_CONFIGURE: 'client_work.configure',

  // Модуль «Филиалы» (ТЗ 2.1.14–2.1.17)
  BRANCHES_READ: 'branches.read',
  BRANCHES_CREATE: 'branches.create',
  BRANCHES_UPDATE: 'branches.update',
  BRANCHES_STATUS: 'branches.status',
  BRANCH_PROFILE_READ: 'branches.profile.read',
  BRANCH_PROFILE_MANAGE: 'branches.profile.manage',
  EQUIPMENT_READ: 'equipment.read',
  EQUIPMENT_MANAGE: 'equipment.manage',
  EQUIPMENT_MOVE: 'equipment.move',
  BRANCHES_ANALYTICS_READ: 'branches.analytics.read',

  // Модуль «Группы и залы»: расписание, посещаемость, пробные (ТЗ 2.1.18–2.1.27).
  // Группы — существующие groups.read / groups.manage. Права «*.own» — только занятия и группы,
  // где пользователь является тренером (coaches.user_id), в пределах области назначения.
  SCHEDULE_READ: 'schedule.read',
  SCHEDULE_READ_OWN: 'schedule.read.own',
  SCHEDULE_MANAGE: 'schedule.manage',
  SCHEDULE_TRANSFER_REQUEST: 'schedule.transfer.request',
  SCHEDULE_TRANSFER_APPROVE: 'schedule.transfer.approve',
  ATTENDANCE_READ: 'attendance.read',
  ATTENDANCE_MARK: 'attendance.mark',
  ATTENDANCE_MARK_OWN: 'attendance.mark.own',
  ATTENDANCE_CORRECT: 'attendance.correct',
  TRIALS_READ: 'trials.read',
  TRIALS_MANAGE: 'trials.manage',
  TRIALS_FEEDBACK: 'trials.feedback',
  TRIALS_FEEDBACK_OWN: 'trials.feedback.own',
  TRIALS_ANALYTICS_READ: 'trials.analytics.read',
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

  {
    code: PERMISSIONS.GROUPS_READ,
    module: 'groups',
    description: 'Просмотр групп, залов, тренеров и расписания',
  },
  {
    code: PERMISSIONS.GROUPS_MANAGE,
    module: 'groups',
    description: 'Создание и изменение групп, залов, тренеров и расписания',
  },
  {
    code: PERMISSIONS.TARIFFS_READ,
    module: 'tariffs',
    description: 'Просмотр справочника тарифов',
  },
  {
    code: PERMISSIONS.TARIFFS_MANAGE,
    module: 'tariffs',
    description: 'Управление тарифами и версиями цен (уровень сети)',
  },
  {
    code: PERMISSIONS.SERVICES_READ,
    module: 'services',
    description: 'Просмотр услуг ребёнка и их истории',
  },
  { code: PERMISSIONS.SERVICES_ENROLL, module: 'services', description: 'Оформление абонемента' },
  {
    code: PERMISSIONS.SERVICES_CHANGE,
    module: 'services',
    description: 'Создание заявок на изменение условий услуги',
  },
  {
    code: PERMISSIONS.SERVICES_CHANGE_APPROVE,
    module: 'services',
    description: 'Проверка, согласование и выполнение изменения условий',
  },
  {
    code: PERMISSIONS.SERVICES_END,
    module: 'services',
    description: 'Завершение отдельной услуги',
  },
  {
    code: PERMISSIONS.SERVICES_EXPEL,
    module: 'services',
    description: 'Полное отчисление ребёнка (закрытие всех услуг)',
  },
  {
    code: PERMISSIONS.SERVICES_TRANSFER,
    module: 'services',
    description: 'Перевод между группами, тренерами и филиалами',
  },
  {
    code: PERMISSIONS.SERVICES_DISCOUNT_SPECIAL,
    module: 'services',
    description: 'Индивидуальные скидки и спецусловия руководства',
  },
  {
    code: PERMISSIONS.MEDICAL_MANAGE,
    module: 'medical',
    description: 'Проверка медицинских документов и временное отстранение',
  },
  { code: PERMISSIONS.TASKS_READ, module: 'tasks', description: 'Просмотр задач в своей области' },
  {
    code: PERMISSIONS.TASKS_CREATE,
    module: 'tasks',
    description: 'Создание задач и запросов в отдел учёта',
  },
  {
    code: PERMISSIONS.TASKS_PROCESS,
    module: 'tasks',
    description: 'Обработка запросов: взять в работу, запросить данные, отклонить',
  },
  {
    code: PERMISSIONS.TASKS_APPROVE,
    module: 'tasks',
    description: 'Согласование запросов в отдел учёта',
  },
  {
    code: PERMISSIONS.TASKS_CONFIGURE,
    module: 'tasks',
    description: 'Настройка типов запросов, сроков, календаря и эскалации',
  },
  {
    code: PERMISSIONS.DOCUMENTS_GENERATE,
    module: 'documents',
    description: 'Формирование документов по шаблонам и докладных',
  },
  {
    code: PERMISSIONS.TEMPLATES_MANAGE,
    module: 'templates',
    description: 'Редактирование шаблонов документов (новые версии)',
  },
  {
    code: PERMISSIONS.TEMPLATES_STAMP,
    module: 'templates',
    description: 'Загрузка изображения печати и реквизитов подписи в шаблон',
  },
  {
    code: PERMISSIONS.CHILDREN_RESPONSIBLE_ASSIGN,
    module: 'children',
    description: 'Назначение ответственного администратора ребёнка',
  },
  {
    code: PERMISSIONS.CLIENT_WORK_MANAGE,
    module: 'client_work',
    description: 'Рабочие статусы и история контактов с семьёй',
  },
  {
    code: PERMISSIONS.CLIENT_WORK_CONFIGURE,
    module: 'client_work',
    description: 'Настройка порогов зоны риска',
  },
  {
    code: PERMISSIONS.BRANCHES_READ,
    module: 'branches',
    description: 'Просмотр реестра и карточки филиалов',
  },
  {
    code: PERMISSIONS.BRANCHES_CREATE,
    module: 'branches',
    description: 'Создание филиала в своей организации',
  },
  {
    code: PERMISSIONS.BRANCHES_UPDATE,
    module: 'branches',
    description: 'Изменение карточки филиала: контакты, график, администратор',
  },
  {
    code: PERMISSIONS.BRANCHES_STATUS,
    module: 'branches',
    description: 'Смена статуса филиала (действует / архив)',
  },
  {
    code: PERMISSIONS.BRANCH_PROFILE_READ,
    module: 'branches',
    description: 'Просмотр характеристики филиала и истории площадей',
  },
  {
    code: PERMISSIONS.BRANCH_PROFILE_MANAGE,
    module: 'branches',
    description: 'Заполнение и корректировка характеристики филиала, залы и площади',
  },
  {
    code: PERMISSIONS.EQUIPMENT_READ,
    module: 'equipment',
    description: 'Просмотр оснащения филиала',
  },
  {
    code: PERMISSIONS.EQUIPMENT_MANAGE,
    module: 'equipment',
    description: 'Учёт оснащения; категории оснащения — на уровне сети',
  },
  {
    code: PERMISSIONS.EQUIPMENT_MOVE,
    module: 'equipment',
    description: 'Перемещение оснащения между филиалами и залами',
  },
  {
    code: PERMISSIONS.BRANCHES_ANALYTICS_READ,
    module: 'branches',
    description: 'Производственная мощность и показатели филиала',
  },
  {
    code: PERMISSIONS.SCHEDULE_READ,
    module: 'schedule',
    description: 'Календарь занятий, залов и тренеров в своей области',
  },
  {
    code: PERMISSIONS.SCHEDULE_READ_OWN,
    module: 'schedule',
    description: 'Свои группы и занятия (тренер) в разрешённых филиалах',
  },
  {
    code: PERMISSIONS.SCHEDULE_MANAGE,
    module: 'schedule',
    description: 'Разовые занятия, переносы, отмены, праздники и замены (методист)',
  },
  {
    code: PERMISSIONS.SCHEDULE_TRANSFER_REQUEST,
    module: 'schedule',
    description: 'Заявка на перенос своего занятия',
  },
  {
    code: PERMISSIONS.SCHEDULE_TRANSFER_APPROVE,
    module: 'schedule',
    description: 'Согласование заявок на перенос занятий (методист)',
  },
  {
    code: PERMISSIONS.ATTENDANCE_READ,
    module: 'attendance',
    description: 'Табель посещаемости, история отметок и выгрузка',
  },
  {
    code: PERMISSIONS.ATTENDANCE_MARK,
    module: 'attendance',
    description: 'Отметка посещаемости на занятиях филиала',
  },
  {
    code: PERMISSIONS.ATTENDANCE_MARK_OWN,
    module: 'attendance',
    description: 'Отметка посещаемости на своих занятиях (тренер)',
  },
  {
    code: PERMISSIONS.ATTENDANCE_CORRECT,
    module: 'attendance',
    description: 'Исправление отметок прошедших дней с указанием причины',
  },
  {
    code: PERMISSIONS.TRIALS_READ,
    module: 'trials',
    description: 'Записи на пробные занятия и обратная связь',
  },
  {
    code: PERMISSIONS.TRIALS_MANAGE,
    module: 'trials',
    description: 'Запись на пробное занятие и её отмена',
  },
  {
    code: PERMISSIONS.TRIALS_FEEDBACK,
    module: 'trials',
    description: 'Заполнение и изменение обратной связи после пробного в филиале',
  },
  {
    code: PERMISSIONS.TRIALS_FEEDBACK_OWN,
    module: 'trials',
    description: 'Обратная связь после своих пробных занятий (тренер)',
  },
  {
    code: PERMISSIONS.TRIALS_ANALYTICS_READ,
    module: 'trials',
    description: 'Аналитика пробных занятий и конверсии в первую продажу',
  },
];

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = PERMISSION_CATALOG.map(
  (p) => p.code,
);
