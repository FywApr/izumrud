import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import {
  Building2,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  Dumbbell,
  LayoutDashboard,
  Settings,
  Sparkles,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Messages } from '../i18n';

export type ModuleKey = 'childrenParents' | 'enrollments' | 'branches' | 'groupsHalls';

export interface NavItem {
  key: keyof Messages['nav'];
  path: string;
  icon: LucideIcon;
  /** Пункт скрывается без разрешения (сервер всё равно проверяет доступ). */
  permission?: PermissionCode;
  /** Пункт виден при любом из разрешений. */
  anyOf?: readonly PermissionCode[];
  end?: boolean;
  /** Дополнительные пути, при которых пункт считается активным. */
  activePaths?: string[];
}

export const NAV_ITEMS: readonly NavItem[] = [
  { key: 'home', path: '/', icon: LayoutDashboard, end: true },
  { key: 'childrenParents', path: '/children', icon: Users, activePaths: ['/parents'] },
  {
    key: 'enrollments',
    path: '/enrollments',
    icon: ClipboardList,
    activePaths: ['/services'],
  },
  { key: 'branches', path: '/branches', icon: Building2 },
  { key: 'groupsHalls', path: '/groups', icon: Dumbbell, activePaths: ['/halls'] },
  {
    key: 'schedule',
    path: '/schedule',
    icon: CalendarRange,
    anyOf: [PERMISSIONS.SCHEDULE_READ, PERMISSIONS.SCHEDULE_READ_OWN],
  },
  {
    key: 'attendance',
    path: '/attendance',
    icon: ClipboardCheck,
    anyOf: [
      PERMISSIONS.ATTENDANCE_READ,
      PERMISSIONS.ATTENDANCE_MARK,
      PERMISSIONS.ATTENDANCE_MARK_OWN,
    ],
  },
  {
    key: 'trials',
    path: '/trials',
    icon: Sparkles,
    anyOf: [
      PERMISSIONS.TRIALS_READ,
      PERMISSIONS.TRIALS_FEEDBACK_OWN,
      PERMISSIONS.TRIALS_ANALYTICS_READ,
    ],
  },
  { key: 'finance', path: '/finance', icon: Wallet, permission: PERMISSIONS.FINANCE_READ },
  { key: 'settings', path: '/settings', icon: Settings },
];

/** Бизнес-модули первого этапа и ссылки на пункты ТЗ (без реализации на этом шаге). */
export const PLANNED_MODULES: Record<
  ModuleKey,
  { path: string; tz: string; items: string[]; ready?: boolean }
> = {
  childrenParents: {
    path: '/children',
    tz: '2.1.1–2.1.6',
    ready: true,
    items: [
      'Список детей с фильтрами, поиском и статусами',
      'Карточка ребёнка с родителями, услугами, посещаемостью, документами и историей',
      'Скрытие ИИН из общего блока и доступ к нему только по правам',
      'Несколько одновременно активных услуг у ребёнка',
      'История статусов, услуг, переходов и авторов изменений',
      'Отдельный список родителей и связь нескольких детей с одним родителем',
    ],
  },
  enrollments: {
    path: '/enrollments',
    tz: '2.1.7–2.1.13',
    ready: true,
    items: [
      'Оформление абонемента: филиал → тренер → группа → тариф → дни → дата начала',
      'Завершение одной услуги без полного отчисления',
      'Статусы ребёнка и автоматические переходы',
      'Автоматическая классификация продажи',
      'Скидки, акции и спецусловия по правам',
      'Изменение условий услуги без потери истории',
      'Перевод между группами, тренерами и филиалами',
    ],
  },
  branches: {
    path: '/branches',
    tz: '2.1.14–2.1.17',
    ready: true,
    items: [
      'Список и карточка филиала',
      'Несколько собственных филиалов с раздельным и сводным учётом',
      'Анкета-характеристика филиала',
      'Инвентарный учёт оснащения и перемещения между филиалами',
    ],
  },
  groupsHalls: {
    path: '/groups',
    tz: '2.1.18–2.1.27',
    ready: true,
    items: [
      'Отдельные сущности «Группа», «Зал» и «Расписание»',
      'Карточка группы: тренер, зал, расписание, лимит, тарифы',
      'Регулярное расписание и разовые занятия',
      'Отметка посещений тренером или администратором',
      'Единый календарь залов с проверкой конфликтов',
      'Переносы, отмены и исключения без изменения шаблона',
      'История отметок посещаемости',
      'Запись на пробное занятие и обратная связь тренера',
    ],
  },
};
