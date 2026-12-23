import { Menu } from 'lucide-react';
import { RouteSuspense } from '@/app/route-suspense';
import { useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { NotificationsBell } from './NotificationsBell';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { useMessages } from '@/shared/i18n';
import { AppSidebar, BrandMark, SidebarMotto, SidebarNav } from './AppSidebar';
import { Breadcrumbs } from './Breadcrumbs';
import { UserMenu } from './UserMenu';

/**
 * Единый каркас приложения: sidebar (desktop) / выдвижное меню (mobile, tablet),
 * header с хлебными крошками и меню пользователя, основная область контента.
 */
export function ApplicationShell() {
  const m = useMessages();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="flex min-h-dvh bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow"
      >
        К основному содержимому
      </a>
      <AppSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border/60 bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-6 lg:h-18 lg:border-transparent lg:px-8">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon-lg"
                className="lg:hidden"
                aria-label={m.nav.openMenu}
              >
                <Menu aria-hidden />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="left"
              className="sidebar-gradient flex w-72 flex-col border-sidebar-border p-0 text-sidebar-foreground"
            >
              <SheetTitle className="sr-only">{m.nav.mainSection}</SheetTitle>
              <SheetDescription className="sr-only">{m.app.tagline}</SheetDescription>
              <div className="flex h-18 shrink-0 items-center px-5">
                <BrandMark />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 pb-6">
                <SidebarNav onNavigate={() => setMobileOpen(false)} />
              </div>
              <SidebarMotto className="m-4 shrink-0" />
            </SheetContent>
          </Sheet>

          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          <NotificationsBell />
          <UserMenu />
        </header>

        <main
          id="main-content"
          className="mx-auto w-full max-w-[1600px] flex-1 px-4 pt-2 pb-8 sm:px-6"
        >
          <RouteErrorBoundary resetKey={location.pathname}>
            <RouteSuspense>
              <Outlet />
            </RouteSuspense>
          </RouteErrorBoundary>
        </main>
      </div>
    </div>
  );
}
