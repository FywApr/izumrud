import { PERMISSIONS } from '@izumrud/shared';
import { NavLink } from 'react-router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

/** Переключатель внутри раздела «Зачисление и услуги»: справочник тарифов и реестр абонементов (Р3). */
export function EnrollmentsSectionNav() {
  const { can } = useAuth();
  const m = useMessages();
  if (!can(PERMISSIONS.SERVICES_READ) || !can(PERMISSIONS.CHILDREN_READ)) return null;
  const links = [
    ...(can(PERMISSIONS.TARIFFS_READ)
      ? [{ to: '/enrollments/tariffs', label: m.en.tariffs.title }]
      : []),
    { to: '/enrollments/registry', label: m.mop.registry.tab },
    { to: '/enrollments/transfers', label: m.home.transfers.tab },
  ];
  return (
    <nav aria-label={m.nav.enrollments} className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-1 rounded-lg bg-muted p-1">
        {links.map((l) => (
          <li key={l.to}>
            <NavLink
              to={l.to}
              className={({ isActive }) =>
                cn(
                  'inline-flex h-9 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  isActive
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )
              }
            >
              {l.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
