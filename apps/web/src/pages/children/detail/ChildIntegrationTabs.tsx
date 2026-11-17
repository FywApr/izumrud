import { CHILD_STATUS_LABELS, type ChildDetail } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { NotConnectedPanel } from '@/components/children-parents/NotConnected';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { childrenApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

/**
 * Вкладки данных будущих модулей. Пока интеграции нет, показывается честное состояние
 * NOT_CONNECTED — без тестовых абонементов, вымышленных посещений и «0 ₸».
 */
export function ChildServicesTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.notConnected;
  if (child.integrations.services.status === 'NOT_CONNECTED') {
    return <NotConnectedPanel module="enrollments" text={m.servicesText} />;
  }
  return null;
}

export function ChildAttendanceTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.notConnected;
  if (child.integrations.attendance.status === 'NOT_CONNECTED') {
    return <NotConnectedPanel module="attendance" text={m.attendanceText} />;
  }
  return null;
}

export function ChildFinanceTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.notConnected;
  if (child.integrations.finance.status === 'NOT_CONNECTED') {
    return <NotConnectedPanel module="finance" text={m.financeText} />;
  }
  return null;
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
      <Card>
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
        <Card>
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
