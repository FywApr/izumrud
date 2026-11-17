import { Gem } from 'lucide-react';
import { NavLink, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { NAV_ITEMS } from '@/shared/config/navigation';
import { useMessages } from '@/shared/i18n';

export function BrandMark({ className }: { className?: string }) {
  const m = useMessages();
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span className="flex size-9 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
        <Gem className="size-5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold tracking-wide">{m.app.name}</span>
        <span className="block text-xs text-sidebar-foreground/70">{m.app.tagline}</span>
      </span>
    </div>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const m = useMessages();
  const { can } = useAuth();
  const items = NAV_ITEMS.filter((item) => !item.permission || can(item.permission));
  const { pathname } = useLocation();
  const extraActive = (paths?: string[]) =>
    (paths ?? []).some((path) => pathname === path || pathname.startsWith(`${path}/`));

  return (
    <nav aria-label={m.nav.mainSection} className="flex flex-col gap-1">
      {items.map((item) => (
        <NavLink
          key={item.key}
          to={item.path}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive: routeActive }) => {
            const isActive = routeActive || extraActive(item.activePaths);
            return cn(
              'flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
              'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
              isActive && 'bg-sidebar-accent text-sidebar-accent-foreground shadow-inner',
            );
          }}
        >
          {({ isActive: routeActive }) => (
            <>
              <item.icon
                className={cn(
                  'size-4.5 shrink-0',
                  (routeActive || extraActive(item.activePaths)) && 'text-sidebar-primary',
                )}
                aria-hidden
              />
              <span className="truncate">{m.nav[item.key]}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/** Боковая панель для desktop (lg+). На мобильных та же навигация открывается в Sheet. */
export function AppSidebar() {
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex">
      <div className="flex h-16 items-center px-5">
        <BrandMark />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4">
        <SidebarNav />
      </div>
    </aside>
  );
}
