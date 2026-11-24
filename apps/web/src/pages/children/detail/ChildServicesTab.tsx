import {
  PERMISSIONS,
  SERVICE_END_REASON_LABELS,
  type ChildDetail,
  type ServiceListItem,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Briefcase,
  CircleStop,
  Eye,
  History,
  Pencil,
  Plus,
  UserMinus,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import {
  ChangeConditionsDialog,
  EndServiceDialog,
  ExpelDialog,
  TransferDialog,
} from '@/components/enrollments/ServiceDialogs';
import { SaleTypeBadge, TariffCategoryBadge } from '@/components/enrollments/badges';
import { slotsSummary } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { PanelCard } from './ChildSidePanel';

type DialogKind = 'change' | 'transfer' | 'end';

function ServiceCard({
  service,
  onAction,
}: {
  service: ServiceListItem;
  onAction?: (kind: DialogKind) => void;
}) {
  const m = useMessages().en;
  const { can } = useAuth();
  const ended = service.status === 'ENDED';
  const utc = { timeZone: 'UTC' } as const;
  return (
    <li className="rounded-2xl border border-border/70 bg-card p-4" data-testid="service-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/services/${service.id}`}
              className="font-semibold hover:text-primary hover:underline"
            >
              {service.tariff.name}
            </Link>
            <TariffCategoryBadge category={service.category} />
            {service.openChangeRequestId ? (
              <StatusBadge label={m.services.pendingChange} tone="warning" />
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            {service.branch.name}
            {service.group ? ` · ${service.group.name}` : ''}
            {service.coach ? ` · ${service.coach.fullName}` : ''}
          </p>
          <p className="text-sm">
            {slotsSummary(service.current.slots)} · {m.services.since}{' '}
            {formatDate(service.startDate, utc)}
            {ended
              ? ` ${m.services.until} ${formatDate(service.endedOn, utc)}`
              : service.plannedEndDate
                ? ` ${m.services.until} ${formatDate(service.plannedEndDate, utc)}`
                : ''}
          </p>
          {ended && service.endReason ? (
            <p className="text-xs text-muted-foreground">
              {SERVICE_END_REASON_LABELS[service.endReason]}
            </p>
          ) : null}
        </div>
        <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:flex-col sm:items-end">
          <p className="text-lg font-bold tabular-nums">
            {formatMoney(service.current.finalPrice)}
          </p>
          <SaleTypeBadge saleType={service.saleType} />
          {!ended && onAction ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${m.services.actionMenu}: ${service.tariff.name}`}
                >
                  <Plus aria-hidden />
                  {m.services.actionMenu}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link to={`/services/${service.id}`}>
                    <Eye aria-hidden />
                    {m.services.open}
                  </Link>
                </DropdownMenuItem>
                {can(PERMISSIONS.SERVICES_CHANGE) && !service.openChangeRequestId ? (
                  <DropdownMenuItem onSelect={() => onAction('change')}>
                    <Pencil aria-hidden />
                    {m.services.change}
                  </DropdownMenuItem>
                ) : null}
                {can(PERMISSIONS.SERVICES_TRANSFER) ? (
                  <DropdownMenuItem onSelect={() => onAction('transfer')}>
                    <ArrowRightLeft aria-hidden />
                    {m.services.transfer}
                  </DropdownMenuItem>
                ) : null}
                {can(PERMISSIONS.SERVICES_END) ? (
                  <DropdownMenuItem onSelect={() => onAction('end')}>
                    <CircleStop aria-hidden />
                    {m.services.end}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button asChild variant="ghost" size="sm">
              <Link to={`/services/${service.id}`}>
                <Eye aria-hidden />
                {m.services.open}
              </Link>
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Вкладка «Услуги» (ТЗ 2.1.8): несколько действующих услуг, у каждой — своё меню «+ Действие»
 * («Изменить условия», «Перевести», «Завершить услугу»); «Отчислить» закрывает все услуги.
 */
export function ChildServicesTab({ child }: { child: ChildDetail }) {
  const m = useMessages().en;
  const { can } = useAuth();
  const [dialog, setDialog] = useState<{ kind: DialogKind; serviceId: string } | null>(null);
  const [expelOpen, setExpelOpen] = useState(false);
  const services = useQuery<Awaited<ReturnType<typeof enrollmentsApi.childServices>>, ApiError>({
    queryKey: ['child-services', child.id],
    queryFn: () => enrollmentsApi.childServices(child.id),
    enabled: can(PERMISSIONS.SERVICES_READ),
  });

  if (!can(PERMISSIONS.SERVICES_READ))
    return <p className="surface p-5 text-sm text-muted-foreground">{m.services.noRights}</p>;
  if (services.isLoading) return <LoadingSkeleton variant="table" />;
  if (services.error || !services.data)
    return (
      <ErrorState requestId={services.error?.requestId} onRetry={() => void services.refetch()} />
    );

  const data = services.data;
  const canEnroll = data.abilities.enroll && can(PERMISSIONS.SERVICES_ENROLL);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-end gap-2">
        {data.abilities.expel && data.active.length > 0 ? (
          <Button variant="outline" onClick={() => setExpelOpen(true)}>
            <UserMinus aria-hidden />
            {m.services.expel}
          </Button>
        ) : null}
        {canEnroll ? (
          <Button asChild>
            <Link to={`/enrollments/new?childId=${child.id}`}>
              <Plus aria-hidden />
              {m.services.enroll}
            </Link>
          </Button>
        ) : null}
      </div>
      <PanelCard icon={Briefcase} title={m.services.active}>
        {data.active.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.services.noneActive}</p>
        ) : (
          <ul className="space-y-3">
            {data.active.map((s) => (
              <ServiceCard
                key={s.id}
                service={s}
                onAction={(kind) => setDialog({ kind, serviceId: s.id })}
              />
            ))}
          </ul>
        )}
      </PanelCard>
      <PanelCard icon={History} title={m.services.ended}>
        {data.ended.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.services.noneEnded}</p>
        ) : (
          <ul className="space-y-3">
            {data.ended.map((s) => (
              <ServiceCard key={s.id} service={s} />
            ))}
          </ul>
        )}
      </PanelCard>

      {dialog ? (
        <>
          <ChangeConditionsDialog
            serviceId={dialog.serviceId}
            open={dialog.kind === 'change'}
            onOpenChange={(open) => !open && setDialog(null)}
          />
          <TransferDialog
            serviceId={dialog.serviceId}
            open={dialog.kind === 'transfer'}
            onOpenChange={(open) => !open && setDialog(null)}
          />
          <EndServiceDialog
            serviceId={dialog.serviceId}
            open={dialog.kind === 'end'}
            onOpenChange={(open) => !open && setDialog(null)}
          />
        </>
      ) : null}
      <ExpelDialog childId={child.id} open={expelOpen} onOpenChange={setExpelOpen} />
    </div>
  );
}
