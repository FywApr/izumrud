import { PERMISSIONS, type PermissionCode } from '@izumrud/shared';
import { RouteSuspense } from '@/app/route-suspense';
import { Navigate, NavLink, Outlet } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages, type Messages } from '@/shared/i18n';
import { CrmSettingsPage } from './CrmSettingsPage';

const LINKS: {
  key: keyof Messages['crm']['nav'] | keyof Messages['reg']['nav'];
  path: string;
  end?: boolean;
  permission: PermissionCode;
}[] = [
  {
    key: 'settings',
    path: '/settings/integrations',
    end: true,
    permission: PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
  },
  {
    key: 'bitrix24',
    path: '/settings/integrations/bitrix24',
    permission: PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE,
  },
  {
    key: 'journal',
    path: '/settings/integrations/log',
    permission: PERMISSIONS.INTEGRATIONS_CRM_LOG_READ,
  },
  {
    key: 'bulk',
    path: '/settings/integrations/bulk',
    permission: PERMISSIONS.CLIENT_WORK_BULK_REMINDERS,
  },
  {
    key: 'registry',
    path: '/settings/integrations/registry',
    permission: PERMISSIONS.INTEGRATIONS_REGISTRY_READ,
  },
  {
    key: 'queues',
    path: '/settings/integrations/queues',
    permission: PERMISSIONS.INTEGRATIONS_QUEUES_READ,
  },
  {
    key: 'apiClients',
    path: '/settings/integrations/api-clients',
    permission: PERMISSIONS.API_CLIENTS_MANAGE,
  },
];

/** Подразделы «Интеграции»: подключение CRM, журнал/очередь, рассылки (ТЗ 2.4.4–2.4.5). */
export function IntegrationsLayout() {
  const m = useMessages();
  const { can } = useAuth();
  const links = LINKS.filter((l) => can(l.permission));
  if (links.length === 0)
    return (
      <ErrorState
        variant="forbidden"
        title={m.common.forbiddenTitle}
        description={m.common.forbiddenText}
      />
    );
  return (
    <div className="space-y-5">
      {links.length > 1 ? (
        <nav aria-label={m.crm.nav.label}>
          <ul className="flex flex-wrap gap-2">
            {links.map((l) => (
              <li key={l.key}>
                <NavLink
                  to={l.path}
                  end={l.end}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex h-9 items-center rounded-full border px-4 text-sm font-medium transition-colors',
                      isActive
                        ? 'border-primary bg-accent text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )
                  }
                >
                  {l.key in m.crm.nav
                    ? m.crm.nav[l.key as keyof Messages['crm']['nav']]
                    : m.reg.nav[l.key as keyof Messages['reg']['nav']]}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <RouteSuspense>
        <Outlet />
      </RouteSuspense>
    </div>
  );
}

/** Индекс раздела: настройки подключения либо первый доступный подраздел. */
export function IntegrationsIndex() {
  const { can } = useAuth();
  if (can(PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE)) return <CrmSettingsPage />;
  const first = LINKS.find((l) => can(l.permission));
  return first ? <Navigate to={first.path} replace /> : null;
}
