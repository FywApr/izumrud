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
  SCHEDULE_SUBSTITUTIONS_MANAGE: 'schedule.substitutions.manage',
  SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN: 'schedule.substitutions.confirm.own',
  SCHEDULE_SUBSTITUTIONS_APPROVE: 'schedule.substitutions.approve',
  ATTENDANCE_READ: 'attendance.read',
  ATTENDANCE_MARK: 'attendance.mark',
  ATTENDANCE_MARK_OWN: 'attendance.mark.own',
  ATTENDANCE_CORRECT: 'attendance.correct',
  TRIALS_READ: 'trials.read',
  TRIALS_MANAGE: 'trials.manage',
  TRIALS_FEEDBACK: 'trials.feedback',
  TRIALS_FEEDBACK_OWN: 'trials.feedback.own',
  TRIALS_ANALYTICS_READ: 'trials.analytics.read',

  // Модуль «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21). Каждое действие с деньгами —
  // отдельное право; область (организация → филиал) проверяется на сервере для каждой операции.
  FINANCE_READ: 'finance.read',
  FINANCE_CHARGES_READ: 'finance.charges.read',
  FINANCE_CHARGES_MANAGE: 'finance.charges.manage',
  FINANCE_PAYMENTS_CREATE: 'finance.payments.create',
  FINANCE_PAYMENTS_REALLOCATE: 'finance.payments.reallocate',
  FINANCE_RECALC_REQUEST: 'finance.recalc.request',
  FINANCE_RECALC_APPROVE: 'finance.recalc.approve',
  FINANCE_REFUNDS_MANAGE: 'finance.refunds.manage',
  FINANCE_DEBT_WRITE_OFF: 'finance.debt.write_off',
  FINANCE_TARIFFS_MASS_RECALC: 'finance.tariffs.mass_recalc',
  FINANCE_PERIOD_CLOSE: 'finance.period.close',
  FINANCE_REPORTS_READ: 'finance.reports.read',
  FINANCE_PAYMENT_METHODS_MANAGE: 'finance.payment_methods.manage',
  FINANCE_BANK_MATCH: 'finance.bank.match',
  // Замечания заказчика 30.11.2026
  FINANCE_PRICE_RETROACTIVE: 'finance.tariffs.price_retroactive',
  FINANCE_TRIAL_OFFSET_LATE: 'finance.trial_offset.late',

  // Модуль «Сотрудники» — кадры (ТЗ 2.3.1–2.3.3). Должность (кадровое название) прав не даёт:
  // права определяются только ролью и областью доступа (ТЗ 2.3.2).
  EMPLOYEES_READ: 'employees.read',
  EMPLOYEES_MANAGE: 'employees.manage',
  EMPLOYEES_CONFIGURE: 'employees.configure',
  EMPLOYEES_CONTACTS_READ: 'employees.contacts.read',
  EMPLOYEES_DOCUMENTS_READ: 'employees.documents.read',
  EMPLOYEES_DOCUMENTS_MANAGE: 'employees.documents.manage',
  EMPLOYEES_DOCUMENTS_MEDICAL_READ: 'employees.documents.medical.read',
  EMPLOYEES_ABSENCES_READ: 'employees.absences.read',
  EMPLOYEES_ABSENCES_MANAGE: 'employees.absences.manage',
  EMPLOYEES_ANALYTICS_READ: 'employees.analytics.read',

  // Заявки на спортивные разряды (ТЗ 2.3.6–2.3.7). Назначение ролям — только system_admin до
  // согласования матрицы (Q-A1, Q-HR-04).
  RANKS_APPLICATIONS_CREATE: 'ranks.applications.create',
  RANKS_APPLICATIONS_READ: 'ranks.applications.read',
  RANKS_APPLICATIONS_PROCESS: 'ranks.applications.process',

  // Настройки зарплаты (ТЗ 2.3.11–2.3.15, фаза B5). Зарплаты — чувствительные данные; назначение
  // ролям — только system_admin до согласования матрицы (Q-A3, Q-PAY-07).
  PAYROLL_SETTINGS_READ: 'payroll.settings.read',
  PAYROLL_SETTINGS_MANAGE: 'payroll.settings.manage',
  PAYROLL_TAXES_APPROVE: 'payroll.taxes.approve',

  // Атрибуция оплат тренеру (ТЗ 2.3.10, фаза B6): «доступна тренеру, руководителю и ответственному
  // администратору филиала». Чтение по области доступа / только собственные данные тренера.
  // Назначение ролям — только system_admin до согласования матрицы (Q-A3, Q-PAY-07).
  PAYROLL_ATTRIBUTION_READ: 'payroll.attribution.read',
  PAYROLL_ATTRIBUTION_READ_OWN: 'payroll.attribution.read.own',

  // Расчёт зарплаты (ТЗ 2.3.10–2.3.17, фаза B8). Зарплатные ведомости — чувствительные данные.
  // Назначение ролям — только system_admin до согласования матрицы (Q-A3, Q-PAY-07).
  PAYROLL_CALCULATE: 'payroll.calculate',
  PAYROLL_APPROVE: 'payroll.approve',
  PAYROLL_CORRECTIONS_MANAGE: 'payroll.corrections.manage',
  PAYROLL_READ: 'payroll.read',
  PAYROLL_READ_OWN: 'payroll.read.own',
  // Выплаты и выгрузки (ТЗ 2.3.12, 2.3.16, фаза B9). Только system_admin до согласования
  // матрицы (Q-A3, Q-PAY-07): «рассчитал ≠ утвердил ≠ выплатил».
  PAYROLL_PAYOUTS_MANAGE: 'payroll.payouts.manage',
  PAYROLL_EXPORT: 'payroll.export',

  // Аналитика клиентской работы и тренеров (ТЗ 2.4.3, 2.3.13; фаза B7). Чтение по области доступа.
  // Администратор без этого права видит только собственную базу (client_work.manage). Назначение
  // ролям — только system_admin до согласования матрицы (Q-A3).
  CLIENT_WORK_ANALYTICS_READ: 'client_work.analytics.read',
  COACHES_ANALYTICS_READ: 'coaches.analytics.read',
  COACHES_ANALYTICS_FINANCE_READ: 'coaches.analytics.finance.read',

  // Интеграция с внешней CRM (ТЗ 2.4.4, 2.4.5; фаза B12). Действия «Позвонить/Написать/Поздравить» —
  // существующее client_work.manage. Назначение ролям — только system_admin до согласования (Q-A3).
  INTEGRATIONS_CRM_CONFIGURE: 'integrations.crm.configure',
  INTEGRATIONS_CRM_LOG_READ: 'integrations.crm.log.read',
  INTEGRATIONS_CRM_RETRY: 'integrations.crm.retry',
  CLIENT_WORK_BULK_REMINDERS: 'client_work.bulk_reminders',

  // Жизненный цикл ребёнка (ТЗ 2.4.1, фаза B11): лента из существующих журналов; события каждого типа
  // дополнительно фильтруются правом своего модуля. Назначение — только system_admin до согласования (Q-A3).
  CHILDREN_LIFECYCLE_READ: 'children.lifecycle.read',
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
    code: PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE,
    module: 'schedule',
    description: 'Назначение и отмена замен тренеров на занятиях (ТЗ 2.3.5)',
  },
  {
    code: PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN,
    module: 'schedule',
    description: 'Подтверждение замены замещающим тренером (только свои замены, ТЗ 2.3.5)',
  },
  {
    code: PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE,
    module: 'schedule',
    description: 'Подтверждение замены методистом (ТЗ 2.3.5)',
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
  {
    code: PERMISSIONS.FINANCE_READ,
    module: 'finance',
    description: 'Финансы и оплаты: оплаты, лицевые счета, должники, обязательства, возвраты',
  },
  {
    code: PERMISSIONS.FINANCE_CHARGES_READ,
    module: 'finance',
    description: 'Реестр и карточки начислений с расчётом',
  },
  {
    code: PERMISSIONS.FINANCE_CHARGES_MANAGE,
    module: 'finance',
    description: 'Ручное начисление по услуге без автоначисления и запуск начислений',
  },
  {
    code: PERMISSIONS.FINANCE_PAYMENTS_CREATE,
    module: 'finance',
    description: 'Внесение ручной оплаты',
  },
  {
    code: PERMISSIONS.FINANCE_PAYMENTS_REALLOCATE,
    module: 'finance',
    description: 'Изменение распределения оплаты и зачёт остатка лицевого счёта',
  },
  {
    code: PERMISSIONS.FINANCE_RECALC_REQUEST,
    module: 'finance',
    description: 'Заявления на перерасчёт (справка, отпуск, индивидуальный)',
  },
  {
    code: PERMISSIONS.FINANCE_RECALC_APPROVE,
    module: 'finance',
    description: 'Согласование перерасчётов и корректировок начислений',
  },
  {
    code: PERMISSIONS.FINANCE_REFUNDS_MANAGE,
    module: 'finance',
    description: 'Оформление и подтверждение возвратов',
  },
  {
    code: PERMISSIONS.FINANCE_DEBT_WRITE_OFF,
    module: 'finance',
    description: 'Списание задолженности (отдельная операция)',
  },
  {
    code: PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC,
    module: 'finance',
    description: 'Массовый перерасчёт действующих привязок тарифа',
  },
  {
    code: PERMISSIONS.FINANCE_PERIOD_CLOSE,
    module: 'finance',
    description: 'Закрытие расчётного месяца',
  },
  {
    code: PERMISSIONS.FINANCE_REPORTS_READ,
    module: 'finance',
    description: 'Финансовые отчёты, сверка и выгрузка в Excel',
  },
  {
    code: PERMISSIONS.FINANCE_PAYMENT_METHODS_MANAGE,
    module: 'finance',
    description: 'Справочник способов оплаты',
  },
  {
    code: PERMISSIONS.FINANCE_BANK_MATCH,
    module: 'finance',
    description: 'Разбор нераспознанных оплат: привязка к ребёнку и возврат',
  },
  {
    code: PERMISSIONS.FINANCE_PRICE_RETROACTIVE,
    module: 'finance',
    description:
      'Изменение цены тарифа с текущего или прошлого месяца (перерасчёт и корректировки)',
  },
  {
    code: PERMISSIONS.FINANCE_TRIAL_OFFSET_LATE,
    module: 'finance',
    description: 'Зачёт оплаты пробного после срока (решение руководителя с причиной)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_READ,
    module: 'employees',
    description: 'Просмотр списка и карточек сотрудников (без контактов и документов)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_MANAGE,
    module: 'employees',
    description:
      'Создание и изменение сотрудников, назначений, графиков, комментариев, регалий; увольнение',
  },
  {
    code: PERMISSIONS.EMPLOYEES_CONFIGURE,
    module: 'employees',
    description: 'Справочники подразделений и должностей, кадровые настройки организации',
  },
  {
    code: PERMISSIONS.EMPLOYEES_CONTACTS_READ,
    module: 'employees',
    description: 'Просмотр телефона и email сотрудников (персональные данные)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_DOCUMENTS_READ,
    module: 'employees',
    description: 'Просмотр обычных документов сотрудников (договоры и др.)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_DOCUMENTS_MANAGE,
    module: 'employees',
    description: 'Загрузка, проверка и архивирование документов сотрудников',
  },
  {
    code: PERMISSIONS.EMPLOYEES_DOCUMENTS_MEDICAL_READ,
    module: 'employees',
    description:
      'Медицинские справки, медкнижка и справка о несудимости сотрудников (просмотр и скачивание журналируются)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_ABSENCES_READ,
    module: 'employees',
    description: 'Просмотр отпусков и отсутствий сотрудников (документы больничных — отдельно)',
  },
  {
    code: PERMISSIONS.EMPLOYEES_ABSENCES_MANAGE,
    module: 'employees',
    description: 'Ввод, согласование и отмена отпусков и отсутствий сотрудников',
  },
  {
    code: PERMISSIONS.EMPLOYEES_ANALYTICS_READ,
    module: 'employees',
    description: 'Кадровая сводка: численность, новые, уволенные, документы к обновлению',
  },
  {
    code: PERMISSIONS.RANKS_APPLICATIONS_CREATE,
    module: 'ranks',
    description: 'Подача тренером заявок на разряды (только свои заявки, ТЗ 2.3.6)',
  },
  {
    code: PERMISSIONS.RANKS_APPLICATIONS_READ,
    module: 'ranks',
    description: 'Просмотр заявок на разряды в области доступа (ТЗ 2.3.6)',
  },
  {
    code: PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
    module: 'ranks',
    description:
      'Менеджер по разрядам: рассмотрение, документы, возврат в черновик, решение по разряду (ТЗ 2.3.6–2.3.7)',
  },
  {
    code: PERMISSIONS.PAYROLL_SETTINGS_READ,
    module: 'payroll',
    description:
      'Просмотр настроек зарплаты: условия оплаты сотрудников, ставки, шаблоны мотивации, справочники (чувствительно, ТЗ 2.3.11–2.3.15)',
  },
  {
    code: PERMISSIONS.PAYROLL_SETTINGS_MANAGE,
    module: 'payroll',
    description:
      'Изменение настроек зарплаты: условия оплаты, ставки, шаблоны мотивации, KPI-планы, справочники бонусов/удержаний/налогов (ТЗ 2.3.11–2.3.15)',
  },
  {
    code: PERMISSIONS.PAYROLL_TAXES_APPROVE,
    module: 'payroll',
    description:
      'Утверждение налогов, отчислений и удержаний справочника: без утверждения расчёт не применяет их автоматически (Q-PAY-06)',
  },
  {
    code: PERMISSIONS.PAYROLL_ATTRIBUTION_READ,
    module: 'payroll',
    description:
      'Атрибуция оплат тренерам в области доступа: ожидаемо/факт/разница, расшифровка по детям, сверка (чувствительно, ТЗ 2.3.10)',
  },
  {
    code: PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN,
    module: 'payroll',
    description:
      'Тренер: собственная атрибуция оплат (ожидаемо/факт/неоплатившие дети), без данных других тренеров (ТЗ 2.3.10)',
  },
  {
    code: PERMISSIONS.PAYROLL_CALCULATE,
    module: 'payroll',
    description:
      'Расчёт зарплаты: запуск и предпросмотр расчёта периода, передача на утверждение (ТЗ 2.3.10–2.3.15)',
  },
  {
    code: PERMISSIONS.PAYROLL_APPROVE,
    module: 'payroll',
    description:
      'Утверждение зарплатного периода и возврат на доработку, комментарии руководителя; нельзя утверждать период со своей ведомостью (ТЗ 2.3.15–2.3.16)',
  },
  {
    code: PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE,
    module: 'payroll',
    description:
      'Ручные корректировки ведомостей и разовые доплаты/удержания с основанием и автором (ТЗ 2.3.11, 2.3.13)',
  },
  {
    code: PERMISSIONS.PAYROLL_READ,
    module: 'payroll',
    description:
      'Просмотр зарплатных ведомостей организации: суммы, строки, расшифровка базы (чувствительно, ТЗ 2.3.16)',
  },
  {
    code: PERMISSIONS.PAYROLL_PAYOUTS_MANAGE,
    module: 'payroll',
    description:
      'Регистрация и отмена фактических выплат по утверждённым ведомостям (ТЗ 2.3.12, 2.3.16); утверждение выплат не создаёт',
  },
  {
    code: PERMISSIONS.PAYROLL_EXPORT,
    module: 'payroll',
    description:
      'Выгрузка ведомостей и реестра выплат в Excel с учётом фильтров и области доступа (ТЗ 2.3.16)',
  },
  {
    code: PERMISSIONS.PAYROLL_READ_OWN,
    module: 'payroll',
    description:
      'Сотрудник: собственные утверждённые ведомости (суммы, строки), без данных других сотрудников (ТЗ 2.3.16)',
  },
  {
    code: PERMISSIONS.CLIENT_WORK_ANALYTICS_READ,
    module: 'analytics',
    description:
      'Показатели клиентской работы по администраторам/филиалам: продление, удержание, своевременная оплата, отток, риски (ТЗ 2.4.3)',
  },
  {
    code: PERMISSIONS.COACHES_ANALYTICS_READ,
    module: 'analytics',
    description:
      'Показатели тренеров: дети, группы, посещаемость, продление, удержание, пробные (ТЗ 2.3.13, 2.4.3)',
  },
  {
    code: PERMISSIONS.COACHES_ANALYTICS_FINANCE_READ,
    module: 'analytics',
    description: 'Финансовые колонки показателей тренеров: задолженность детей тренера (ТЗ 2.3.10)',
  },
  {
    code: PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
    module: 'integrations',
    description:
      'Подключение внешней CRM (AmoCRM): адрес, доступы (только ввод), секрет webhook, проверка соединения (ТЗ 2.4.4)',
  },
  {
    code: PERMISSIONS.INTEGRATIONS_CRM_LOG_READ,
    module: 'integrations',
    description: 'Журнал интеграции и очередь событий CRM в своей области (ТЗ 2.4.5)',
  },
  {
    code: PERMISSIONS.INTEGRATIONS_CRM_RETRY,
    module: 'integrations',
    description: 'Ручной повтор отправки события в CRM с защитой от дублей (ТЗ 2.4.5)',
  },
  {
    code: PERMISSIONS.CLIENT_WORK_BULK_REMINDERS,
    module: 'client_work',
    description:
      'Рассылка напоминаний об оплате и запросов причины ухода через каналы CRM — только с предпросмотром получателей (ТЗ 2.4.5)',
  },
  {
    code: PERMISSIONS.CHILDREN_LIFECYCLE_READ,
    module: 'children',
    description:
      'Полный жизненный цикл ребёнка (пробное → абонементы → отчисление) и причины ухода; события видны по правам их модулей (ТЗ 2.4.1)',
  },
];

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = PERMISSION_CATALOG.map(
  (p) => p.code,
);
