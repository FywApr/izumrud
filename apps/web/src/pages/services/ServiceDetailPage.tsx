import { TransferRecalcBlock } from '@/components/finance/TransferRecalcBlock';
import {
  CHILD_STATUS_LABELS,
  CONDITION_KIND_LABELS,
  DISCOUNT_TYPE_LABELS,
  SERVICE_END_REASON_LABELS,
  type ChangeRequestView,
  type ServiceConditionView,
  type ServiceDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  BadgeCheck,
  CircleStop,
  ClipboardList,
  FileClock,
  History,
  Layers,
  Pencil,
  Ticket,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { ServicePayStatus } from '@/components/finance/ServicePayStatus';
import { PageHeader } from '@/components/common/PageHeader';
import {
  ChangeConditionsDialog,
  EndServiceDialog,
  TransferDialog,
} from '@/components/enrollments/ServiceDialogs';
import {
  ChangeRequestBadge,
  SaleTypeBadge,
  ServiceStatusBadge,
  TariffCategoryBadge,
} from '@/components/enrollments/badges';
import { VoucherInfoList } from '@/components/enrollments/ChildVoucherInfo';
import { slotsSummary } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { servicesApi } from '@/shared/api/enrollments-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { PanelCard } from '../children/detail/ChildSidePanel';

const UTC = { timeZone: 'UTC' } as const;

function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

function period(
  c: Pick<ServiceConditionView, 'validFrom' | 'validTo'>,
  labels: { open: string; sameDay: string },
) {
  if (c.validTo !== null && c.validTo < c.validFrom)
    return `${formatDate(c.validFrom, UTC)} · ${labels.sameDay}`;
  return `${formatDate(c.validFrom, UTC)} — ${c.validTo ? formatDate(c.validTo, UTC) : labels.open}`;
}

type RequestAction = 'check' | 'approve' | 'execute' | 'reject' | 'cancel' | 'notify-parent';

function RequestActions({
  service,
  request,
}: {
  service: ServiceDetail;
  request: ChangeRequestView;
}) {
  const m = useMessages().en;
  const queryClient = useQueryClient();
  const [action, setAction] = useState<RequestAction | null>(null);
  const [comment, setComment] = useState('');
  const mutation = useMutation({
    mutationFn: () =>
      servicesApi.requestAction(
        service.id,
        request.id,
        action as RequestAction,
        comment.trim() || undefined,
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['services', service.id], updated);
      void queryClient.invalidateQueries({ queryKey: ['services', service.id] });
      void queryClient.invalidateQueries({ queryKey: ['child-services'] });
      setAction(null);
      setComment('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const labels: Record<RequestAction, string> = {
    check: m.detail.requestActions.check,
    approve: m.detail.requestActions.approve,
    execute: m.detail.requestActions.execute,
    reject: m.detail.requestActions.reject,
    cancel: m.detail.requestActions.cancel,
    'notify-parent': m.detail.requestActions.notify,
  };
  const a = request.abilities;
  const available: RequestAction[] = [
    ...(a.check ? (['check'] as const) : []),
    ...(a.approve ? (['approve'] as const) : []),
    ...(a.execute ? (['execute'] as const) : []),
    ...(a.notify ? (['notify-parent'] as const) : []),
    ...(a.reject ? (['reject'] as const) : []),
    ...(a.cancel ? (['cancel'] as const) : []),
  ];
  if (available.length === 0) return null;
  const commentRequired = action === 'reject' || action === 'notify-parent';
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {available.map((key) => (
          <Button
            key={key}
            size="sm"
            variant={key === 'reject' || key === 'cancel' ? 'outline' : 'default'}
            onClick={() => setAction(key)}
          >
            {labels[key]}
          </Button>
        ))}
      </div>
      <Dialog open={action !== null} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{action ? labels[action] : ''}</DialogTitle>
            <DialogDescription>
              {action === 'notify-parent' ? m.detail.notifyHint : m.changeDialog.title}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="request-comment">{m.common.comment}</Label>
            <Textarea
              id="request-comment"
              rows={3}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)}>
              {m.common.cancel}
            </Button>
            <Button
              disabled={mutation.isPending || (commentRequired && !comment.trim())}
              onClick={() => mutation.mutate()}
            >
              {action ? labels[action] : ''}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ChangeRequestCard({
  service,
  request,
}: {
  service: ServiceDetail;
  request: ChangeRequestView;
}) {
  const m = useMessages().en;
  const p = request.preview;
  return (
    <li className="space-y-3 rounded-2xl border border-border/70 p-4" data-testid="change-request">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ChangeRequestBadge status={request.status} />
          <span className="text-sm text-muted-foreground">
            {m.detail.effectiveFrom} {formatDate(request.effectiveFrom, UTC)}
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {request.createdBy?.fullName ?? '—'} · {formatDateTime(request.createdAt)}
        </span>
      </div>
      <p className="text-sm">{request.reason}</p>
      {p ? (
        <dl className="grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-4">
          <Item label={m.detail.proposed}>
            {m.common.calendarMonths(request.proposed.durationMonths)}
          </Item>
          <Item label={m.form.discount}>{DISCOUNT_TYPE_LABELS[p.discountType]}</Item>
          <Item label={m.quote.base}>{formatMoney(p.basePrice)}</Item>
          <Item label={m.quote.final}>{formatMoney(p.finalPrice)}</Item>
        </dl>
      ) : request.previewError ? (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          {m.detail.previewError}: {request.previewError}
        </p>
      ) : null}
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {request.events.map((e) => (
          <li key={e.id}>
            <span className="font-medium text-foreground">
              {m.detail.events[e.action] ?? e.action}
            </span>{' '}
            · {e.actor?.fullName ?? '—'} · {formatDateTime(e.createdAt)}
            {e.comment ? ` · «${e.comment}»` : ''}
          </li>
        ))}
      </ol>
      {request.status === 'EXECUTED' ? (
        <p
          className={
            request.parentEvent?.delivery === 'DELIVERED'
              ? 'text-xs text-emerald-700'
              : 'text-xs text-amber-700'
          }
          data-testid="parent-event"
        >
          {request.parentEvent?.delivery === 'DELIVERED'
            ? m.v2.parentEventDelivered
            : m.v2.parentEventPending}
        </p>
      ) : null}
      <RequestActions service={service} request={request} />
    </li>
  );
}

/** Карточка услуги (ТЗ 2.1.8, 2.1.12, 2.1.13): условия, их версии, переводы и заявки. */
export function ServiceDetailPage() {
  const m = useMessages().en;
  const mop = useMessages().mop;
  const { id = '' } = useParams();
  const [dialog, setDialog] = useState<'change' | 'transfer' | 'end' | null>(null);
  const service = useQuery<ServiceDetail, ApiError>({
    queryKey: ['services', id],
    queryFn: () => servicesApi.get(id),
  });
  const history = useQuery({
    queryKey: ['services', id, 'history', service.data?.conditions.length, service.data?.status],
    queryFn: () => servicesApi.history(id),
    enabled: service.isSuccess,
  });

  if (service.isLoading) return <LoadingSkeleton variant="page" />;
  if (service.error || !service.data)
    return (
      <ErrorState
        description={
          service.error?.status === 404
            ? 'Услуга не найдена или недоступна в вашей области.'
            : undefined
        }
        requestId={service.error?.requestId}
        onRetry={service.error?.status === 404 ? undefined : () => void service.refetch()}
      />
    );
  const s = service.data;
  const current = s.conditions.find((c) => c.validTo === null) ?? s.conditions[0]!;
  const hasOpenRequest = s.openChangeRequestId !== null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={s.tariff.name}
        description={`${m.detail.title} · ${s.child.fullName}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {s.abilities.change && !hasOpenRequest ? (
              <Button variant="outline" onClick={() => setDialog('change')}>
                <Pencil aria-hidden />
                {m.services.change}
              </Button>
            ) : null}
            {s.abilities.transfer ? (
              <Button variant="outline" onClick={() => setDialog('transfer')}>
                <ArrowRightLeft aria-hidden />
                {m.services.transfer}
              </Button>
            ) : null}
            {s.abilities.end ? (
              <Button variant="destructive" onClick={() => setDialog('end')}>
                <CircleStop aria-hidden />
                {m.services.end}
              </Button>
            ) : null}
          </div>
        }
      />

      <section className="surface p-4 sm:p-5" aria-label={m.detail.title}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <ServiceStatusBadge status={s.status} />
          <TariffCategoryBadge category={s.category} />
          <SaleTypeBadge saleType={s.saleType} />
          <ServicePayStatus service={s} child={s.child} serviceLabel={s.tariff.name} />
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Item label={m.detail.child}>
            <Link
              to={`/children/${s.child.id}?tab=services`}
              className="hover:text-primary hover:underline"
            >
              {s.child.fullName}
            </Link>
            <span className="block text-xs font-normal text-muted-foreground">
              {CHILD_STATUS_LABELS[s.child.status]}
            </span>
          </Item>
          <Item label={`${m.form.branch} · ${m.form.group}`}>
            {s.branch.name}
            {s.group ? ` · ${s.group.name}` : ''}
          </Item>
          <Item label={m.form.coach}>{s.coach?.fullName ?? '—'}</Item>
          <Item label={m.form.days}>
            <span data-testid="service-days">{slotsSummary(current.slots)}</span>
          </Item>
          <Item label={m.cf.paymentTypeLabel}>
            {m.cf.paymentTypes[s.paymentType] ?? s.paymentType}
            {current.surchargeOption ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {current.surchargeOption.name} · {formatMoney(current.surchargeOption.amount)}
              </span>
            ) : null}
          </Item>
          {current.coachCategory ? (
            <Item label={m.v2.coachCategory}>{current.coachCategory.name}</Item>
          ) : null}
          <Item label={m.detail.period}>
            {formatDate(s.startDate, UTC)} — {formatDate(s.endedOn ?? s.plannedEndDate, UTC)}
          </Item>
          {s.transfers.length > 0 ? (
            <Item label={m.form.group}>
              <span data-testid="segment-since">
                {s.group?.name ?? '—'} ·{' '}
                {fill(mop.segment.since, {
                  date: formatDate(s.segment?.validFrom ?? current.validFrom, UTC),
                })}
              </span>
            </Item>
          ) : null}
          <Item label={m.quote.final}>{formatMoney(current.finalPrice)}</Item>
          {s.voucherApplicationNumber ? (
            <Item label={m.detail.voucherNumber}>{s.voucherApplicationNumber}</Item>
          ) : null}
          {s.endReason ? (
            <Item label={SERVICE_END_REASON_LABELS[s.endReason]}>{s.endComment ?? '—'}</Item>
          ) : null}
        </dl>
        {s.comment ? <p className="mt-4 text-sm text-muted-foreground">{s.comment}</p> : null}
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4">
          <PanelCard icon={ClipboardList} title={m.detail.requests}>
            {s.changeRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m.detail.noRequests}</p>
            ) : (
              <ul className="space-y-3">
                {s.changeRequests.map((r) => (
                  <ChangeRequestCard key={r.id} service={s} request={r} />
                ))}
              </ul>
            )}
          </PanelCard>
        </div>

        <aside className="space-y-4">
          {s.voucherInfo ? (
            <PanelCard icon={Ticket} title={m.cf.voucherInfo}>
              <VoucherInfoList info={s.voucherInfo} />
            </PanelCard>
          ) : null}
          <PanelCard icon={BadgeCheck} title={m.detail.sale}>
            {s.sale ? (
              <dl className="space-y-2">
                <Item label={m.form.saleType}>
                  <SaleTypeBadge saleType={s.sale.saleType} />
                </Item>
                <Item label={m.detail.attributionLabel}>
                  {m.detail.attribution[s.sale.attribution] ?? s.sale.attribution}
                </Item>
                {s.sale.saleType !== 'FIRST_SALE' ? (
                  <Item label={m.v2.responsible}>
                    {s.sale.responsibleAdmin?.fullName ?? m.v2.responsibleMissing}
                  </Item>
                ) : null}
                {s.sale.branch ? <Item label={m.form.branch}>{s.sale.branch.name}</Item> : null}
                <Item label={m.detail.soldBy}>
                  {s.sale.soldBy?.fullName ?? '—'} · {formatDateTime(s.sale.soldAt)}
                </Item>
                {s.sale.gapReferenceDate ? (
                  <Item label={m.detail.gapFrom}>{formatDate(s.sale.gapReferenceDate, UTC)}</Item>
                ) : null}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">{m.common.noData}</p>
            )}
          </PanelCard>
          <PanelCard icon={FileClock} title={m.detail.audit}>
            <ol className="space-y-2">
              {(history.data ?? []).map((h) => (
                <li key={h.id} className="text-sm">
                  <span className="font-medium">{m.detail.auditActions[h.action] ?? h.action}</span>
                  <span className="block text-xs text-muted-foreground">
                    {h.actor?.fullName ?? '—'} · {formatDateTime(h.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
            {history.data?.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <History className="size-4" aria-hidden />
                {m.common.noData}
              </p>
            ) : null}
          </PanelCard>
        </aside>
      </div>

      <PanelCard icon={Layers} title={m.detail.history}>
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
              <tr>
                {[
                  '№',
                  m.detail.period,
                  `${m.form.group} / ${m.form.coach}`,
                  m.form.tariff,
                  m.form.days,
                  m.form.discount,
                  m.quote.final,
                  m.detail.soldBy,
                ].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 font-medium first:pl-5 last:pr-5">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.conditions.map((c) => (
                <tr
                  key={c.id}
                  className="border-t border-border/60 align-top"
                  data-testid="condition-row"
                >
                  <td className="py-2.5 pr-3 pl-5">
                    <span className="font-medium">{c.version}</span>
                    <span className="block text-xs text-muted-foreground">
                      {CONDITION_KIND_LABELS[c.kind]}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{period(c, m.detail)}</td>
                  <td className="px-3 py-2.5">
                    {c.branch.name}
                    {c.group ? ` · ${c.group.name}` : ''}
                    <span className="block text-xs text-muted-foreground">
                      {c.coach?.fullName ?? '—'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {c.tariffSnapshot.name}
                    <span className="block text-xs text-muted-foreground">
                      {formatMoney(c.basePrice)} · {m.common.calendarMonths(c.durationMonths)}
                    </span>
                    {c.paymentType !== 'REGULAR' ? (
                      <span className="block text-xs text-muted-foreground">
                        {m.cf.paymentTypes[c.paymentType]}
                        {c.surchargeOption ? `: ${c.surchargeOption.name}` : ''}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{slotsSummary(c.slots)}</td>
                  <td className="px-3 py-2.5">
                    {DISCOUNT_TYPE_LABELS[c.discountType]}
                    {c.discountType !== 'NONE' ? (
                      <span className="block text-xs text-muted-foreground">
                        {Number(c.discountPercent)}% · −{formatMoney(c.discountAmount)}
                        {c.discountValidUntil
                          ? ` · до ${formatDate(c.discountValidUntil, UTC)}`
                          : ''}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 font-semibold whitespace-nowrap tabular-nums">
                    {formatMoney(c.finalPrice)}
                    {Number(c.voucherFundingAmount) > 0 ? (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {m.quote.voucher}: {formatMoney(c.voucherFundingAmount)} · {m.quote.parent}:{' '}
                        {formatMoney(c.parentAmount)}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-5 pl-3 text-xs text-muted-foreground">
                    {c.createdBy?.fullName ?? '—'}
                    <span className="block">{formatDateTime(c.createdAt)}</span>
                    {c.reason ? <span className="block text-foreground">{c.reason}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PanelCard>

      <PanelCard icon={ArrowRightLeft} title={m.detail.transfers}>
        {s.transfers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.detail.noTransfers}</p>
        ) : (
          <ul className="space-y-2">
            {s.transfers.map((t) => (
              <li key={t.id} className="rounded-xl border border-border/70 p-3 text-sm">
                <span className="font-medium">{formatDate(t.transferDate, UTC)}</span>:{' '}
                {t.from.branch}
                {t.from.group ? ` · ${t.from.group}` : ''} ({t.from.coach ?? '—'}) → {t.to.branch}
                {t.to.group ? ` · ${t.to.group}` : ''} ({t.to.coach ?? '—'})
                <span className="block text-xs text-muted-foreground">
                  {t.reason} · {t.createdBy?.fullName ?? '—'}
                </span>
                <dl className="mt-2 grid gap-2 rounded-lg bg-muted/40 p-2 text-xs sm:grid-cols-2">
                  {t.split.before ? (
                    <Item label={`${m.v2.splitBefore} (${t.split.before.tariff})`}>
                      {formatDate(t.split.before.from, UTC)} – {formatDate(t.split.before.to, UTC)}{' '}
                      · {formatMoney(t.split.before.monthlyPrice)} {m.v2.monthly}
                    </Item>
                  ) : null}
                  <Item label={`${m.v2.splitAfter} (${t.split.after.tariff})`}>
                    {formatDate(t.split.after.from, UTC)} – {formatDate(t.split.after.to, UTC)} ·{' '}
                    {formatMoney(t.split.after.monthlyPrice)} {m.v2.monthly}
                  </Item>
                </dl>
                <span
                  className={
                    t.financeDecisionRequired
                      ? 'mt-2 block rounded-lg bg-amber-50 p-2 text-xs text-amber-800'
                      : 'mt-1 block text-xs text-muted-foreground'
                  }
                  data-testid="transfer-finance"
                >
                  {t.financeDecisionRequired ? m.v2.financeDecision : m.v2.noFinanceDecision}
                </span>
                <TransferRecalcBlock transferId={t.id} />
              </li>
            ))}
            <li className="text-xs text-muted-foreground">{m.detail.split}</li>
          </ul>
        )}
      </PanelCard>

      <ChangeConditionsDialog
        serviceId={s.id}
        open={dialog === 'change'}
        onOpenChange={(o) => !o && setDialog(null)}
      />
      <TransferDialog
        serviceId={s.id}
        open={dialog === 'transfer'}
        onOpenChange={(o) => !o && setDialog(null)}
      />
      <EndServiceDialog
        serviceId={s.id}
        open={dialog === 'end'}
        onOpenChange={(o) => !o && setDialog(null)}
      />
    </div>
  );
}
