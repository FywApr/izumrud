import { CHILD_STATUS_LABELS, PERMISSIONS, type ChildDetail } from '@izumrud/shared';
import { ChildFinancePanel } from '@/components/finance/ChildFinancePanel';
import { useAuth } from '@/shared/auth/auth-context';
import { useQuery } from '@tanstack/react-query';
import { NotConnectedPanel } from '@/components/children-parents/NotConnected';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { childrenApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

export function ChildAttendanceTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.notConnected;
  if (child.integrations.attendance.status === 'NOT_CONNECTED') {
    return <NotConnectedPanel module="attendance" text={m.attendanceText} />;
  }
  return null;
}

export function ChildFinanceTab({ child }: { child: ChildDetail }) {
  const messages = useMessages();
  const { can } = useAuth();
  // Без права на финансы данные не раскрываются — это не «модуль не подключён».
  if (!can(PERMISSIONS.FINANCE_READ))
    return <p className="text-sm text-muted-foreground">{messages.fin.common.noAccess}</p>;
  if (child.integrations.finance.status === 'NOT_CONNECTED') {
    return <NotConnectedPanel module="finance" text={messages.cp.notConnected.financeText} />;
  }
  return <ChildFinancePanel child={{ id: child.id, fullName: child.fullName }} />;
}

/** Дополнительные сведения и история статусов (ТЗ 2.1.5). */
export function ChildExtraTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.detail;
  const statuses = useQuery({
    queryKey: ['children', child.id, 'status-history', child.status],
    queryFn: () => childrenApi.statusHistory(child.id),
    enabled: child.abilities.readHistory,
  });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="surface">
        <CardHeader>
          <CardTitle className="text-base">{m.extra.notes}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm whitespace-pre-wrap">
            {child.notes ?? <span className="text-muted-foreground">{m.extra.noNotes}</span>}
          </p>
        </CardContent>
      </Card>
      {child.abilities.readHistory ? (
        <Card className="surface">
          <CardHeader>
            <CardTitle className="text-base">{m.extra.statusHistory}</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-2">
              {statuses.data?.map((item) => (
                <li key={item.id} className="text-sm">
                  <span className="font-medium">
                    {item.previousStatus ? `${CHILD_STATUS_LABELS[item.previousStatus]} → ` : ''}
                    {CHILD_STATUS_LABELS[item.newStatus]}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {formatDateTime(item.changedAt)} · {item.changedBy?.fullName ?? '—'}
                    {item.reason ? ` · ${item.reason}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
