import { Gem } from 'lucide-react';
import { NavLink, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { NAV_GROUP_ORDER, NAV_ITEMS } from '@/shared/config/navigation';
import { useMessages } from '@/shared/i18n';

export function BrandMark({ className }: { className?: string }) {
  const m = useMessages();
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span className="flex size-10 items-center justify-center rounded-xl bg-white/10 text-sidebar-primary ring-1 ring-white/15">
        <Gem className="size-5.5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block text-lg font-semibold tracking-[0.08em]">{m.app.brand}</span>
        <span className="block text-[11px] tracking-wide text-sidebar-foreground/70 uppercase">
          {m.app.brandSubtitle}
        </span>
      </span>
    </div>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const m = useMessages();
  const { can } = useAuth();
  const items = NAV_ITEMS.filter(
    (item) =>
      (!item.permission || can(item.permission)) && (!item.anyOf || item.anyOf.some((p) => can(p))),
  );
  const { pathname } = useLocation();
  const extraActive = (paths?: string[]) =>
    (paths ?? []).some((path) => pathname === path || pathname.startsWith(`${path}/`));
  // Пункты группируются по разделам; группа без доступных пунктов не показывается.
  const groups = NAV_GROUP_ORDER.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((g) => g.items.length > 0);

  return (
    <nav aria-label={m.nav.mainSection} className="flex flex-col gap-3">
      {groups.map(({ group, items: groupItems }) => (
        <div
          key={group}
          role="group"
          aria-labelledby={group === 'main' ? undefined : `nav-group-${group}`}
        >
          {group === 'main' ? null : (
            <p
              id={`nav-group-${group}`}
              className="px-3.5 pb-1 text-[11px] font-semibold tracking-wider text-sidebar-foreground/55 uppercase"
            >
              {m.navGroups[group]}
            </p>
          )}
          <ul className="flex flex-col gap-0.5">
            {groupItems.map((item) => (
              <li key={item.key}>
                <NavLink
                  to={item.path}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive: routeActive }) => {
                    const isActive = routeActive || extraActive(item.activePaths);
                    return cn(
                      'flex min-h-10 items-center gap-3 rounded-xl px-3.5 text-[15px] font-medium transition-colors',
                      'text-sidebar-foreground/85 hover:bg-white/8 hover:text-white',
                      'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
                      isActive && 'bg-sidebar-accent text-white shadow-sm hover:bg-sidebar-accent',
                    );
                  }}
                >
                  {({ isActive: routeActive }) => (
                    <>
                      <item.icon
                        className={cn(
                          'size-5 shrink-0',
                          (routeActive || extraActive(item.activePaths)) && 'text-white',
                        )}
                        aria-hidden
                      />
                      <span className="truncate">{m.nav[item.key]}</span>
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * Карточка-девиз внизу панели (из макетов, декоративная). При невысоком окне скрывается,
 * чтобы место занимали пункты меню.
 */
export function SidebarMotto({ className }: { className?: string }) {
  const m = useMessages();
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-2xl border border-white/15 bg-white/5 p-4 text-sm leading-snug text-sidebar-foreground/90',
        '[@media(max-height:960px)]:hidden',
        className,
      )}
    >
      <Gem className="size-7 shrink-0 text-sidebar-primary" aria-hidden />
      <span>{m.app.motto}</span>
    </div>
  );
}

/** Боковая панель для desktop (lg+). На мобильных та же навигация открывается в Sheet. */
export function AppSidebar() {
  return (
    <aside className="sidebar-gradient sticky top-0 hidden h-dvh w-64 shrink-0 flex-col text-sidebar-foreground lg:flex">
      <div className="flex h-20 shrink-0 items-center px-6">
        <BrandMark />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
        <SidebarNav />
      </div>
      <SidebarMotto className="m-4 shrink-0" />
    </aside>
  );
}
