import { PERMISSION_CATALOG, type PermissionCode } from './permissions.js';

/**
 * Каталог функций пакета франшизы (ТЗ 2.5.9: «пакет определяет доступный функционал галочками»; ADR-061).
 * Функция включает набор модулей `PERMISSION_CATALOG[].module`. Гейтинг на сервере
 * (`AccessControlService.loadContext`) отбрасывает разрешения модулей, чья функция не включена в действующей
 * версии пакета организации-франчайзи. Состав функций ТЗ не перечисляет — деление предложено разработкой (Q-FR-07).
 */
export const FEATURE_CODES = [
  'children',
  'enrollments',
  'schedule',
  'finance',
  'employees',
  'payroll',
  'analytics',
  'documents_templates',
  'client_work',
  'equipment',
  'integrations',
  'checklists',
  'library',
  'academy',
] as const;

export type FeatureCode = (typeof FEATURE_CODES)[number];

export interface FeatureDefinition {
  code: FeatureCode;
  label: string;
  /** Модули PERMISSION_CATALOG, которые включает функция. */
  modules: readonly string[];
}

export const FEATURE_CATALOG: readonly FeatureDefinition[] = [
  {
    code: 'children',
    label: 'Дети и родители',
    modules: ['children', 'parents', 'documents', 'medical', 'communications', 'personal_data'],
  },
  { code: 'enrollments', label: 'Зачисление, услуги и тарифы', modules: ['services', 'tariffs'] },
  {
    code: 'schedule',
    label: 'Группы, расписание, посещаемость и пробные',
    modules: ['groups', 'schedule', 'attendance', 'trials'],
  },
  { code: 'finance', label: 'Финансы', modules: ['finance'] },
  {
    code: 'employees',
    label: 'Сотрудники и разряды',
    modules: ['employees', 'ranks', 'timesheet'],
  },
  { code: 'payroll', label: 'Зарплата', modules: ['payroll'] },
  { code: 'analytics', label: 'Аналитика, отчёты и ОПиУ', modules: ['analytics'] },
  { code: 'documents_templates', label: 'Шаблоны документов', modules: ['templates'] },
  { code: 'client_work', label: 'Работа с клиентами', modules: ['client_work'] },
  { code: 'equipment', label: 'Оснащение филиалов', modules: ['equipment'] },
  { code: 'integrations', label: 'Интеграции', modules: ['integrations'] },
  { code: 'checklists', label: 'Конструктор и прохождение чек-листов', modules: ['checklists'] },
  { code: 'library', label: 'Библиотека материалов', modules: ['library'] },
  { code: 'academy', label: 'Академия: курсы, тесты и сертификаты', modules: ['academy'] },
];

/**
 * Модули ядра: не выключаются пакетом (кабинет, пользователи и доступ, аудит, файлы, обращения в ГО/задачи,
 * карточка франчайзи, филиалы). Все остальные модули обязаны входить ровно в одну функцию — это проверяет
 * тест `features.spec.ts`, чтобы новый модуль не оказался «открытым по умолчанию».
 */
export const ALWAYS_ON_MODULES: readonly string[] = [
  'users',
  'access',
  'audit',
  'files',
  'franchise',
  'tasks',
  'branches',
  // Стандарты бренда и аудиты ГО — не отключаются пакетом (ТЗ 2.5.11–2.5.12, ADR-070).
  'standards',
  'audits',
];

const MODULE_TO_FEATURE = new Map<string, FeatureCode>();
for (const feature of FEATURE_CATALOG) {
  for (const module of feature.modules) MODULE_TO_FEATURE.set(module, feature.code);
}
const PERMISSION_TO_MODULE = new Map<string, string>(
  PERMISSION_CATALOG.map((p) => [p.code, p.module]),
);

export function isFeatureCode(value: string): value is FeatureCode {
  return (FEATURE_CODES as readonly string[]).includes(value);
}

/** Функция, включающая разрешение; null — разрешение ядра (всегда доступно). */
export function featureOfPermission(permission: PermissionCode): FeatureCode | null {
  const module = PERMISSION_TO_MODULE.get(permission);
  if (!module || ALWAYS_ON_MODULES.includes(module)) return null;
  // Неизвестный модуль считается опциональным и без функции → закрыт (fail-closed): см. features.spec.ts.
  return MODULE_TO_FEATURE.get(module) ?? ('__unmapped__' as FeatureCode);
}

/** Разрешено ли разрешение набором включённых функций пакета. */
export function isPermissionEnabledByFeatures(
  permission: PermissionCode,
  enabled: ReadonlySet<string>,
): boolean {
  const feature = featureOfPermission(permission);
  return feature === null || enabled.has(feature);
}
