import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import {
  Building2,
  Network,
  CalendarRange,
  ClipboardCheck,
  ListChecks,
  ClipboardList,
  Award,
  BookOpen,
  Clock,
  GraduationCap,
  BarChart3,
  LineChart,
  Dumbbell,
  DoorOpen,
  Gauge,
  HandCoins,
  HeartHandshake,
  LayoutDashboard,
  FileBarChart,
  Receipt,
  TrendingUp,
  SlidersHorizontal,
  PiggyBank,
  ReceiptText,
  Settings,
  Sparkles,
  UserCog,
  UserRoundCog,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { Messages } from '../i18n';

export type ModuleKey = 'childrenParents' | 'enrollments' | 'branches' | 'groupsHalls';

/** Группы бокового меню (заголовки разделов). `main` — без заголовка. */
export type NavGroupKey =
  'main' | 'mine' | 'clients' | 'lessons' | 'finance' | 'staff' | 'analytics' | 'organization';

export const NAV_GROUP_ORDER: readonly NavGroupKey[] = [
  'main',
  'mine',
  'clients',
  'lessons',
  'finance',
  'staff',
  'analytics',
  'organization',
];

export interface NavItem {
  key: keyof Messages['nav'];
  group: NavGroupKey;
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
  { key: 'home', group: 'main', path: '/', icon: LayoutDashboard, end: true },
  {
    key: 'myCoachDashboard',
    group: 'mine',
    path: '/me/coach-dashboard',
    icon: Gauge,
    anyOf: [PERMISSIONS.SCHEDULE_READ_OWN, PERMISSIONS.COACHES_ANALYTICS_READ],
  },
  {
    key: 'childrenParents',
    group: 'clients',
    path: '/children',
    icon: Users,
    activePaths: ['/parents'],
  },
  {
    key: 'myBase',
    group: 'clients',
    path: '/my-base',
    icon: HeartHandshake,
    anyOf: [PERMISSIONS.CLIENT_WORK_MANAGE, PERMISSIONS.CLIENT_WORK_ANALYTICS_READ],
  },
  {
    key: 'enrollments',
    group: 'clients',
    path: '/enrollments',
    icon: ClipboardList,
    activePaths: ['/services'],
  },
  { key: 'branches', group: 'organization', path: '/branches', icon: Building2 },
  {
    key: 'franchise',
    group: 'organization',
    path: '/franchise',
    icon: Network,
    anyOf: [
      PERMISSIONS.FRANCHISE_READ,
      PERMISSIONS.FRANCHISE_REGISTRATIONS_READ,
      PERMISSIONS.ROYALTY_READ,
      PERMISSIONS.FRANCHISE_NETWORK_READ,
    ],
  },
  {
    key: 'checklists',
    group: 'organization',
    path: '/checklists',
    icon: ListChecks,
    anyOf: [
      PERMISSIONS.CHECKLISTS_READ,
      PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE,
      PERMISSIONS.CHECKLISTS_EXECUTE,
      PERMISSIONS.STANDARDS_READ,
      PERMISSIONS.AUDITS_READ,
      PERMISSIONS.AUDITS_CONDUCT,
    ],
  },
  {
    key: 'library',
    group: 'organization',
    path: '/library',
    icon: BookOpen,
    permission: PERMISSIONS.LIBRARY_READ,
  },
  {
    key: 'academy',
    group: 'organization',
    path: '/academy',
    icon: GraduationCap,
    anyOf: [
      PERMISSIONS.ACADEMY_READ,
      PERMISSIONS.ACADEMY_MANAGE,
      PERMISSIONS.ACADEMY_ASSIGN,
      PERMISSIONS.ACADEMY_ATTEST,
    ],
  },
  {
    key: 'groupsHalls',
    group: 'lessons',
    path: '/groups',
    icon: Dumbbell,
    activePaths: ['/halls'],
  },
  {
    key: 'schedule',
    group: 'lessons',
    path: '/schedule',
    icon: CalendarRange,
    anyOf: [PERMISSIONS.SCHEDULE_READ, PERMISSIONS.SCHEDULE_READ_OWN],
    end: true,
  },
  {
    key: 'substitutions',
    group: 'lessons',
    path: '/schedule/substitutions',
    icon: UserRoundCog,
    anyOf: [
      PERMISSIONS.SCHEDULE_SUBSTITUTIONS_MANAGE,
      PERMISSIONS.SCHEDULE_SUBSTITUTIONS_APPROVE,
      PERMISSIONS.SCHEDULE_SUBSTITUTIONS_CONFIRM_OWN,
    ],
  },
  {
    key: 'attendance',
    group: 'lessons',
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
    group: 'lessons',
    path: '/trials',
    icon: Sparkles,
    anyOf: [
      PERMISSIONS.TRIALS_READ,
      PERMISSIONS.TRIALS_FEEDBACK_OWN,
      PERMISSIONS.TRIALS_ANALYTICS_READ,
    ],
  },
  {
    key: 'finance',
    group: 'finance',
    path: '/finance',
    icon: Wallet,
    permission: PERMISSIONS.FINANCE_READ,
  },
  {
    key: 'pnl',
    group: 'finance',
    path: '/pnl',
    icon: TrendingUp,
    permission: PERMISSIONS.PNL_READ,
  },
  {
    key: 'expenses',
    group: 'finance',
    path: '/expenses',
    icon: Receipt,
    permission: PERMISSIONS.EXPENSES_READ,
  },
  {
    key: 'employees',
    group: 'staff',
    path: '/employees',
    icon: UserCog,
    permission: PERMISSIONS.EMPLOYEES_READ,
  },
  {
    key: 'timesheet',
    group: 'staff',
    path: '/timesheet',
    icon: Clock,
    anyOf: [PERMISSIONS.TIMESHEET_SELF, PERMISSIONS.TIMESHEET_READ],
  },
  {
    key: 'ranks',
    group: 'lessons',
    path: '/ranks',
    icon: Award,
    anyOf: [
      PERMISSIONS.RANKS_APPLICATIONS_CREATE,
      PERMISSIONS.RANKS_APPLICATIONS_READ,
      PERMISSIONS.RANKS_APPLICATIONS_PROCESS,
    ],
  },
  {
    key: 'payroll',
    group: 'finance',
    path: '/payroll',
    icon: HandCoins,
    anyOf: [
      PERMISSIONS.PAYROLL_SETTINGS_READ,
      PERMISSIONS.PAYROLL_ATTRIBUTION_READ,
      PERMISSIONS.PAYROLL_READ,
      PERMISSIONS.PAYROLL_CALCULATE,
      PERMISSIONS.PAYROLL_APPROVE,
      PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE,
    ],
  },
  {
    key: 'earningsBasis',
    group: 'mine',
    path: '/me/earnings-basis',
    icon: PiggyBank,
    permission: PERMISSIONS.PAYROLL_ATTRIBUTION_READ_OWN,
  },
  {
    key: 'myPayslips',
    group: 'mine',
    path: '/me/payslips',
    icon: ReceiptText,
    permission: PERMISSIONS.PAYROLL_READ_OWN,
  },
  {
    key: 'clientWorkAnalytics',
    group: 'analytics',
    path: '/analytics/client-work',
    icon: LineChart,
    anyOf: [PERMISSIONS.CLIENT_WORK_ANALYTICS_READ, PERMISSIONS.CLIENT_WORK_MANAGE],
  },
  {
    key: 'leaveReasonsReport',
    group: 'analytics',
    path: '/analytics/leave-reasons',
    icon: DoorOpen,
    permission: PERMISSIONS.CLIENT_WORK_ANALYTICS_READ,
  },
  {
    key: 'coachesAnalytics',
    group: 'analytics',
    path: '/coaches/analytics',
    icon: BarChart3,
    anyOf: [PERMISSIONS.COACHES_ANALYTICS_READ],
  },
  {
    key: 'reports',
    group: 'analytics',
    path: '/reports',
    icon: FileBarChart,
    permission: PERMISSIONS.ANALYTICS_REPORTS_READ,
    end: true,
    activePaths: ['/reports/base'],
  },
  {
    key: 'reportBuilder',
    group: 'analytics',
    path: '/reports/builder',
    icon: SlidersHorizontal,
    permission: PERMISSIONS.ANALYTICS_BUILDER_USE,
  },
  {
    key: 'kpiDashboard',
    group: 'analytics',
    path: '/analytics/dashboard',
    icon: Gauge,
    permission: PERMISSIONS.ANALYTICS_KPI_READ,
  },
  {
    key: 'kpiCapacity',
    group: 'analytics',
    path: '/analytics/capacity',
    icon: Building2,
    permission: PERMISSIONS.ANALYTICS_KPI_READ,
  },
  {
    key: 'kpiEmployees',
    group: 'analytics',
    path: '/analytics/employees',
    icon: UserRoundCog,
    permission: PERMISSIONS.ANALYTICS_EMPLOYEES_READ,
  },
  {
    key: 'kpiTrials',
    group: 'analytics',
    path: '/analytics/trials',
    icon: Sparkles,
    permission: PERMISSIONS.TRIALS_ANALYTICS_READ,
  },
  { key: 'settings', group: 'organization', path: '/settings', icon: Settings },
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
