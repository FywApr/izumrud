import { ROLE_LABELS, isRoleCode } from '@izumrud/shared';
import { KeyRound, LogOut, Settings } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { initials } from '@/shared/lib/format';

export function UserMenu() {
  const m = useMessages();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  if (!user) return null;

  const primaryRole = user.assignments[0]?.role;
  const roleLabel = primaryRole
    ? isRoleCode(primaryRole.code)
      ? ROLE_LABELS[primaryRole.code]
      : primaryRole.name
    : null;

  async function handleLogout() {
    setPending(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      toast.error(m.common.unexpectedError);
    } finally {
      setPending(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-10 gap-2 px-1.5 sm:px-2"
          aria-label={user.fullName}
          data-testid="user-menu-trigger"
        >
          <Avatar className="size-8">
            <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">
              {initials(user.fullName)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-40 truncate text-left text-sm leading-tight md:block">
            <span className="block truncate font-medium">{user.fullName}</span>
            {roleLabel ? (
              <span className="block truncate text-xs text-muted-foreground">{roleLabel}</span>
            ) : null}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium" data-testid="user-menu-name">
            {user.fullName}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/settings')}>
          <Settings aria-hidden />
          {m.nav.settings}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate('/account/password')}>
          <KeyRound aria-hidden />
          {m.auth.changePassword}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleLogout} disabled={pending} data-testid="logout-button">
          <LogOut aria-hidden />
          {m.auth.logout}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
