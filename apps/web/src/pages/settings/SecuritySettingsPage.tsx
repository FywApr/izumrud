import { MonitorSmartphone } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

export function SecuritySettingsPage() {
  const m = useMessages();
  const { logoutAll } = useAuth();
  const navigate = useNavigate();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MonitorSmartphone className="size-5 text-primary" aria-hidden />
          {m.settings.sessionsTitle}
        </CardTitle>
        <CardDescription>{m.settings.sessionsText}</CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmDialog
          trigger={<Button variant="destructive">{m.auth.logoutAll}</Button>}
          title={m.auth.logoutAllConfirmTitle}
          description={m.auth.logoutAllConfirmText}
          confirmLabel={m.auth.logoutAll}
          destructive
          onConfirm={async () => {
            try {
              await logoutAll();
              navigate('/login', { replace: true });
            } catch {
              toast.error(m.common.unexpectedError);
            }
          }}
        />
      </CardContent>
    </Card>
  );
}
