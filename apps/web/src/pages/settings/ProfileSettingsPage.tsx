import { AccessAssignmentsList } from '@/components/app/AccessAssignmentsList';
import { EntitySummary } from '@/components/common/EntitySummary';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

export function ProfileSettingsPage() {
  const m = useMessages();
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="space-y-4">
      <EntitySummary
        title={user.fullName}
        subtitle={user.email}
        status={
          <StatusBadge
            label={m.userStatus[user.status]}
            tone={user.status === 'ACTIVE' ? 'success' : 'danger'}
          />
        }
        fields={[
          { label: m.settings.email, value: user.email },
          { label: m.dashboard.lastLogin, value: formatDateTime(user.lastLoginAt) },
          {
            label: m.settings.permissions,
            value: user.permissions.length ? (
              <span className="font-mono text-xs">{user.permissions.join(', ')}</span>
            ) : (
              m.settings.noPermissions
            ),
          },
        ]}
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.settings.assignments}</CardTitle>
        </CardHeader>
        <CardContent>
          <AccessAssignmentsList assignments={user.assignments} />
        </CardContent>
      </Card>
    </div>
  );
}
