import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { NavLink, Outlet } from 'react-router';
import { PageHeader } from '@/components/common/PageHeader';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages, type Messages } from '@/shared/i18n';

const TABS: {
  key: keyof Messages['settings'] | 'workStatuses' | 'riskSettings' | 'taskSettings';
  path: string;
  end?: boolean;
  permission?: PermissionCode;
}[] = [
  { key: 'profile', path: '/settings', end: true },
  { key: 'security', path: '/settings/security' },
  { key: 'roles', path: '/settings/roles', permission: PERMISSIONS.ACCESS_READ },
  { key: 'audit', path: '/settings/audit', permission: PERMISSIONS.AUDIT_READ },
  { key: 'templates', path: '/settings/templates', permission: PERMISSIONS.TEMPLATES_MANAGE },
  { key: 'workStatuses', path: '/settings/work-statuses', permission: PERMISSIONS.CHILDREN_READ },
  { key: 'riskSettings', path: '/settings/risk', permission: PERMISSIONS.CHILDREN_READ },
  { key: 'taskSettings', path: '/settings/task-settings', permission: PERMISSIONS.TASKS_CONFIGURE },
];

function tabLabel(m: Messages, key: (typeof TABS)[number]['key']): string {
  if (key === 'workStatuses') return m.care.workStatuses.tab;
  if (key === 'riskSettings') return m.care.riskSettings.tab;
  if (key === 'taskSettings') return m.care.taskSettings.tab;
  return m.settings[key];
}

export function SettingsLayout() {
  const m = useMessages();
  const { can } = useAuth();
  return (
    <div className="space-y-5">
      <PageHeader title={m.settings.title} />
      <nav aria-label={m.settings.title} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b">
          {TABS.filter((tab) => !tab.permission || can(tab.permission)).map((tab) => (
            <li key={tab.key}>
              <NavLink
                to={tab.path}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    '-mb-px inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors',
                    isActive
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )
                }
              >
                {tabLabel(m, tab.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Outlet />
    </div>
  );
}
