import {
  DISCOUNT_TYPE_LABELS,
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  PERMISSIONS,
  SERVICE_END_REASON_LABELS,
  type ChildDetail,
  type ExpulsionView,
  type ServiceListItem,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  Briefcase,
  CircleStop,
  Eye,
  FileWarning,
  History,
  Pencil,
  Plus,
  RefreshCw,
  UserMinus,
} from 'lucide-react';
import { toast } from 'sonner';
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
import { ChildVoucherInfo } from '@/components/enrollments/ChildVoucherInfo';
import { SaleTypeBadge, TariffCategoryBadge } from '@/components/enrollments/badges';
import { ServicePayStatus } from '@/components/finance/ServicePayStatus';
import { slotsSummary } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { ChildDiscountsPanel } from './ChildDiscountsPanel';
import { PanelCard } from './ChildSidePanel';

type DialogKind = 'change' | 'transfer' | 'end';

function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
}

/** Ключ строки: услуга с переводом показывается несколькими сегментами (ПР2). */
function serviceRowKey(s: Pick<ServiceListItem, 'id' | 'segment'>) {
  return `${s.id}:${s.segment?.conditionId ?? ''}`;
}

function ServiceCard({
  service,
  child,
  onAction,
  transferredTo,
}: {
  service: ServiceListItem;
  child: { id: string; fullName: string };
  onAction?: (kind: DialogKind) => void;
  /** Название группы, в которую переведена услуга (для закрытого сегмента). */
  transferredTo?: string | null;
}) {
  const m = useMessages().en;
  const seg = useMessages().mop.segment;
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
            {service.paymentType !== 'REGULAR' ? (
              <StatusBadge
                label={m.cf.paymentTypes[service.paymentType] ?? service.paymentType}
                tone="info"
              />
            ) : null}
            {service.openChangeRequestId ? (
              <StatusBadge label={m.services.pendingChange} tone="warning" />
            ) : null}
          </div>
          {!ended ? (
            <ServicePayStatus service={service} child={child} serviceLabel={service.tariff.name} />
          ) : null}
          <p className="text-sm text-muted-foreground">
            {service.branch.name}
            {service.group ? ` · ${service.group.name}` : ''}
            {service.coach ? ` · ${service.coach.fullName}` : ''}
          </p>
          {ended && service.segment?.endedBy === 'TRANSFER' ? (
            <p className="text-xs font-medium text-amber-700" data-testid="segment-transferred">
              {transferredTo
                ? fill(seg.transferredTo, { group: transferredTo })
                : seg.transferredNoGroup}
            </p>
          ) : null}
          <p className="text-sm">
            {slotsSummary(service.current.slots)} · {m.services.since}{' '}
            {formatDate(
              !ended && service.segment ? service.segment.validFrom : service.startDate,
              utc,
            )}
            {ended
              ? ` ${m.services.until} ${formatDate(service.endedOn, utc)}`
              : service.plannedEndDate
                ? ` ${m.services.until} ${formatDate(service.plannedEndDate, utc)}`
                : ''}
          </p>
          {service.current.discountType !== 'NONE' ? (
            <p className="text-xs text-muted-foreground">
              {m.quote.discount}: {DISCOUNT_TYPE_LABELS[service.current.discountType]}
            </p>
          ) : null}
          {service.saleResponsibleAdmin ? (
            <p className="text-xs text-muted-foreground">
              {m.v2.saleResponsible}: {service.saleResponsibleAdmin.fullName}
            </p>
          ) : null}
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
 * Отчисления ребёнка (ТЗ 2.1.8): дата, основание, документы по утверждённым шаблонам и
 * зависимость от модуля «Финансы». Повтор формирования не создаёт дублей.
 */
function ExpulsionsPanel({
  childId,
  expulsions,
  canExpel,
}: {
  childId: string;
  expulsions: ExpulsionView[];
  canExpel: boolean;
}) {
  const m = useMessages().en;
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: (id: string) => enrollmentsApi.retryExpulsionDocuments(childId, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['child-services', childId] });
      void queryClient.invalidateQueries({ queryKey: ['children', childId, 'generated'] });
      toast.success(m.v2.retried);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const utc = { timeZone: 'UTC' } as const;
  return (
    <PanelCard icon={FileWarning} title={m.v2.expulsionsTitle}>
      <ul className="space-y-3">
        {expulsions.map((e) => {
          const missing = e.documents.some((d) => d.status !== 'GENERATED');
          return (
            <li
              key={e.id}
              className="rounded-2xl border border-border/70 p-4 text-sm"
              data-testid="expulsion"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{m.v2.expelledOn(formatDate(e.expelledOn, utc))}</p>
                  <p className="break-words text-muted-foreground">{e.reason}</p>
                </div>
                {canExpel && missing ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={retry.isPending}
                    onClick={() => retry.mutate(e.id)}
                  >
                    <RefreshCw aria-hidden />
                    {m.v2.retryDocuments}
                  </Button>
                ) : null}
              </div>
              <ul className="mt-2 space-y-1">
                {e.documents.map((d) => (
                  <li key={d.type} className="flex flex-wrap items-center gap-2">
                    <span>{DOCUMENT_TEMPLATE_TYPE_LABELS[d.type]}</span>
                    <StatusBadge
                      label={m.v2.docStatus[d.status] ?? d.status}
                      tone={
                        d.status === 'GENERATED'
                          ? 'success'
                          : d.status === 'FAILED'
                            ? 'danger'
                            : 'warning'
                      }
                    />
                    {d.message ? (
                      <span className="w-full text-xs text-muted-foreground">{d.message}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {e.financeStatus === 'PENDING_FINANCE_MODULE' ? (
                <p className="mt-2 text-xs text-muted-foreground">{m.v2.financePending}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </PanelCard>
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
                key={serviceRowKey(s)}
                service={s}
                child={child}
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
              <ServiceCard
                key={serviceRowKey(s)}
                service={s}
                child={child}
                transferredTo={data.active.find((a) => a.id === s.id)?.group?.name ?? null}
              />
            ))}
          </ul>
        )}
      </PanelCard>

      <ChildDiscountsPanel child={child} />

      <ChildVoucherInfo services={[...data.active, ...data.ended]} />

      {data.expulsions.length > 0 ? (
        <ExpulsionsPanel
          childId={child.id}
          expulsions={data.expulsions}
          canExpel={data.abilities.expel}
        />
      ) : null}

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
      <ExpelDialog
        childId={child.id}
        activeServices={data.active}
        open={expelOpen}
        onOpenChange={setExpelOpen}
      />
    </div>
  );
}
