import { CHILD_STATUS_LABELS, type ChildDetail, type ChildServiceSummary } from '@izumrud/shared';
import { Briefcase, History } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { NotConnectedPanel } from '@/components/children-parents/NotConnected';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { childrenApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { PanelCard } from './ChildSidePanel';

/**
 * Вкладки данных будущих модулей. Пока интеграции нет, показывается честное состояние
 * NOT_CONNECTED — без тестовых абонементов, вымышленных посещений и «0 ₸».
 */
function ServicesTable({
  title,
  icon,
  rows,
  completed,
  emptyText,
}: {
  title: string;
  icon: typeof Briefcase;
  rows: ChildServiceSummary[] | null;
  completed?: boolean;
  emptyText: string;
}) {
  const m = useMessages().cp.detail.services;
  const headers = [
    m.service,
    m.tariff,
    m.coach,
    m.days,
    m.start,
    ...(completed ? [m.end] : []),
    m.status,
  ];
  return (
    <PanelCard icon={icon} title={title}>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
            <tr>
              {headers.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="px-3 py-2.5 font-medium first:pl-5 last:pr-5"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows && rows.length > 0 ? (
              rows.map((service) => (
                <tr key={service.id} className="border-t border-border/60">
                  <td className="py-2.5 pr-3 pl-5">
                    <span className="font-medium">{service.title}</span>
                    {service.groupName ? (
                      <span className="block text-xs text-muted-foreground">
                        {service.groupName}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{formatMoney(service.price)}</td>
                  <td className="px-3 py-2.5">{service.coachName ?? '—'}</td>
                  <td className="px-3 py-2.5">—</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{formatDate(service.startedAt)}</td>
                  {completed ? (
                    <td className="px-3 py-2.5 whitespace-nowrap">{formatDate(service.endedAt)}</td>
                  ) : null}
                  <td className="py-2.5 pr-5 pl-3">{service.status}</td>
                </tr>
              ))
            ) : (
              <tr className="border-t border-border/60">
                <td colSpan={headers.length} className="px-5 py-6 text-sm text-muted-foreground">
                  {/* Закреплено в видимой области: на узком экране таблица прокручивается, а пояснение — нет. */}
                  <span className="sticky left-5 block max-w-[calc(100vw-5rem)] sm:text-center md:max-w-none">
                    {emptyText}
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </PanelCard>
  );
}

/**
 * Услуги ребёнка (ТЗ 2.1.4): текущие и завершённые — отдельными строками, ребёнок может иметь
 * несколько активных услуг. До подключения модуля 2 таблицы показывают «нет данных».
 */
export function ChildServicesTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp;
  const services = child.integrations.services;
  const all = services.status === 'AVAILABLE' ? services.data : null;
  const emptyText =
    services.status === 'NOT_CONNECTED'
      ? `${m.notConnected.title} ${m.notConnected.modules.enrollments}`
      : m.detail.services.none;
  return (
    <div className="space-y-4">
      <ServicesTable
        title={m.detail.services.current}
        icon={Briefcase}
        rows={all ? all.filter((s) => !s.endedAt) : null}
        emptyText={emptyText}
      />
      <ServicesTable
        title={m.detail.services.completed}
        icon={History}
        rows={all ? all.filter((s) => s.endedAt) : null}
        completed
        emptyText={emptyText}
      />
    </div>
  );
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
