import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { RouteSuspense } from '@/app/route-suspense';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { PageHeader } from '@/components/common/PageHeader';
import { SectionSelect } from '@/components/common/ResponsiveTabs';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages, type Messages } from '@/shared/i18n';
import { INTEGRATIONS_PERMISSIONS } from './integrations/crm-logic';

const TABS: {
  key:
    | keyof Messages['settings']
    | 'workStatuses'
    | 'riskSettings'
    | 'leaveReasons'
    | 'taskSettings'
    | 'workCalendar'
    | 'actTemplate'
    | 'hrDepartments'
    | 'hrPositions'
    | 'hrSettings'
    | 'integrations';
  path: string;
  end?: boolean;
  permission?: PermissionCode;
  anyOf?: readonly PermissionCode[];
}[] = [
  { key: 'profile', path: '/settings', end: true },
  { key: 'security', path: '/settings/security' },
  { key: 'roles', path: '/settings/roles', permission: PERMISSIONS.ACCESS_READ },
  { key: 'audit', path: '/settings/audit', permission: PERMISSIONS.AUDIT_READ },
  { key: 'templates', path: '/settings/templates', permission: PERMISSIONS.TEMPLATES_MANAGE },
  {
    key: 'actTemplate',
    path: '/settings/act-template',
    permission: PERMISSIONS.FRANCHISE_FULFILLMENT_READ,
  },
  { key: 'workStatuses', path: '/settings/work-statuses', permission: PERMISSIONS.CHILDREN_READ },
  { key: 'riskSettings', path: '/settings/risk', permission: PERMISSIONS.CHILDREN_READ },
  {
    key: 'leaveReasons',
    path: '/settings/leave-reasons',
    permission: PERMISSIONS.CLIENT_WORK_CONFIGURE,
  },
  { key: 'taskSettings', path: '/settings/task-settings', permission: PERMISSIONS.TASKS_CONFIGURE },
  { key: 'workCalendar', path: '/settings/work-calendar', permission: PERMISSIONS.TASKS_READ },
  { key: 'hrDepartments', path: '/settings/departments', permission: PERMISSIONS.EMPLOYEES_READ },
  { key: 'hrPositions', path: '/settings/positions', permission: PERMISSIONS.EMPLOYEES_READ },
  { key: 'hrSettings', path: '/settings/hr', permission: PERMISSIONS.EMPLOYEES_READ },
  { key: 'integrations', path: '/settings/integrations', anyOf: INTEGRATIONS_PERMISSIONS },
];

function tabLabel(m: Messages, key: (typeof TABS)[number]['key']): string {
  if (key === 'workStatuses') return m.care.workStatuses.tab;
  if (key === 'riskSettings') return m.care.riskSettings.tab;
  if (key === 'leaveReasons') return m.lc.dictionary.tab;
  if (key === 'taskSettings') return m.care.taskSettings.tab;
  if (key === 'workCalendar') return m.wcal.tab;
  if (key === 'actTemplate') return m.fg.act.tab;
  if (key === 'hrDepartments') return m.emp.settings.departmentsTab;
  if (key === 'hrPositions') return m.emp.settings.positionsTab;
  if (key === 'hrSettings') return m.emp.settings.hrTab;
  if (key === 'integrations') return m.crm.tab;
  return m.settings[key];
}

export function SettingsLayout() {
  const m = useMessages();
  const { can } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tabs = TABS.filter(
    (tab) =>
      (!tab.permission || can(tab.permission)) && (!tab.anyOf || tab.anyOf.some((p) => can(p))),
  );
  // Активный раздел: точное совпадение для «Профиля», иначе — самый длинный подходящий префикс.
  const active =
    [...tabs]
      .sort((a, b) => b.path.length - a.path.length)
      .find((tab) =>
        tab.end
          ? pathname === tab.path
          : pathname === tab.path || pathname.startsWith(`${tab.path}/`),
      )?.path ?? '/settings';

  return (
    <div className="space-y-5">
      <PageHeader title={m.settings.title} />
      <div className="lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-6">
        <SectionSelect
          className="mb-5 md:hidden"
          items={tabs.map((tab) => ({ value: tab.path, label: tabLabel(m, tab.key) }))}
          value={active}
          onValueChange={(path) => void navigate(path)}
          label={m.settings.sectionsLabel}
        />
        <nav
          aria-label={m.settings.sectionsLabel}
          className="mb-5 hidden md:block lg:sticky lg:top-20 lg:mb-0"
        >
          <ul className="flex flex-wrap gap-x-1 gap-y-1 border-b lg:flex-col lg:gap-0.5 lg:rounded-xl lg:border lg:bg-card lg:p-2">
            {tabs.map((tab) => (
              <li key={tab.key}>
                <NavLink
                  to={tab.path}
                  end={tab.end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex h-10 items-center px-3 text-sm font-medium transition-colors',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      // md: вкладки с подчёркиванием (переносятся на несколько строк); lg: список слева.
                      '-mb-px border-b-2 lg:mb-0 lg:flex lg:w-full lg:rounded-lg lg:border-b-0',
                      isActive
                        ? 'border-primary text-foreground lg:bg-accent lg:text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground lg:hover:bg-muted',
                    )
                  }
                >
                  {tabLabel(m, tab.key)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          <RouteSuspense>
            <Outlet />
          </RouteSuspense>
        </div>
      </div>
    </div>
  );
}
