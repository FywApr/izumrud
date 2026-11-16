import { Menu } from 'lucide-react';
import { useState } from 'react';
import { Outlet } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { useMessages } from '@/shared/i18n';
import { AppSidebar, BrandMark, SidebarNav } from './AppSidebar';
import { Breadcrumbs } from './Breadcrumbs';
import { UserMenu } from './UserMenu';

/**
 * Единый каркас приложения: sidebar (desktop) / выдвижное меню (mobile, tablet),
 * header с хлебными крошками и меню пользователя, основная область контента.
 */
export function ApplicationShell() {
  const m = useMessages();
  const [mobileOpen, setMobileOpen] = useState(false);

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
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-card/90 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/75 sm:px-6">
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
              className="w-72 border-sidebar-border bg-sidebar p-0 text-sidebar-foreground"
            >
              <SheetTitle className="sr-only">{m.nav.mainSection}</SheetTitle>
              <SheetDescription className="sr-only">{m.app.tagline}</SheetDescription>
              <div className="flex h-16 items-center px-5">
                <BrandMark />
              </div>
              <div className="px-3 py-4">
                <SidebarNav onNavigate={() => setMobileOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>

          <div className="min-w-0 flex-1">
            <Breadcrumbs />
          </div>
          <UserMenu />
        </header>

        <main
          id="main-content"
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8"
        >
          <Outlet />
        </main>
      </div>
    </div>
  );
}
