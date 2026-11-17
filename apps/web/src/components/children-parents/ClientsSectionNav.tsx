import { PERMISSIONS } from '@izumrud/shared';
import { NavLink } from 'react-router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

/** Переключатель «Дети | Родители» раздела клиентов (ТЗ 2.1.6: отдельный список родителей). */
export function ClientsSectionNav() {
  const m = useMessages();
  const { can } = useAuth();
  const items = [
    { to: '/children', label: m.cp.section.children, visible: can(PERMISSIONS.CHILDREN_READ) },
    { to: '/parents', label: m.cp.section.parents, visible: can(PERMISSIONS.PARENTS_READ) },
  ].filter((item) => item.visible);
  if (items.length < 2) return null;
  return (
    <nav aria-label={m.nav.childrenParents} className="inline-flex rounded-lg border bg-card p-1">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) =>
            cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              isActive
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
