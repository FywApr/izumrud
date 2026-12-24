import {
  ADJUSTMENT_KIND_LABELS,
  DISCOUNT_TYPE_LABELS,
  PERMISSIONS,
  RECALC_KIND_LABELS,
  RECALC_STATUS_LABELS,
  TARIFF_CATEGORY_LABELS,
  WEEKDAY_SHORT,
  type ChargeDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { ChargeStatusBadge, Field, Money, MoneyInput } from '@/components/finance/finance-ui';
import {
  RECALC_TONE,
  isMoney,
  ruDay,
  useFinanceMessages,
} from '@/components/finance/finance-utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useMessages } from '@/shared/i18n';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { formatDateTime } from '@/shared/lib/format';

/** Карточка начисления (ТЗ 2.2.6): как посчитано, за какую услугу, по какому тарифу и периоду. */
export function ChargeDetailPage() {
  const { id = '' } = useParams();
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const q = useQuery({ queryKey: ['finance', 'charge', id], queryFn: () => financeApi.charge(id) });
  if (q.isLoading) return <Skeleton className="h-96 w-full" />;
  if (q.error || !q.data) {
    const err = toApiError(q.error);
    return (
      <ErrorState
        description={err.message}
        requestId={err.requestId}
        onRetry={() => void q.refetch()}
      />
    );
  }
  const c = q.data;
  return (
    <div className="space-y-5">
      <Link
        to="/finance?tab=charges"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {t.tabs.charges}
      </Link>
      <PageHeader
        title={t.charges.cardTitle(c.number)}
        description={
          <>
            <Link to={`/children/${c.child.id}?tab=finance`} className="hover:underline">
              {c.child.fullName}
            </Link>{' '}
            · {c.service.id === null ? t.charges.trialService : c.tariff.name} · {c.period} ·{' '}
            {c.branch.name}
            {c.trialBookingId ? (
              <>
                {' '}
                ·{' '}
                <Link to={`/trials?booking=${c.trialBookingId}`} className="hover:underline">
                  {t.charges.trialLink}
                </Link>
              </>
            ) : null}
          </>
        }
        actions={<ChargeActions c={c} />}
      />
      {c.periodClosed ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {t.charges.closed}
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="surface lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">{t.charges.calc}</CardTitle>
          </CardHeader>
          <CardContent>
            <Calculation c={c} />
          </CardContent>
        </Card>
        <Card className="surface">
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2 text-base">
              {t.common.total}
              <ChargeStatusBadge status={c.status} />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-2 text-sm" data-testid="charge-totals">
              {Number(c.voucherFundingAmount ?? 0) > 0 ? (
                <>
                  <Row label={sp.charge.parent}>
                    <Money value={c.amount} />
                  </Row>
                  <Row label={sp.charge.voucher}>
                    <Money value={c.voucherFundingAmount} />
                  </Row>
                  <p className="text-xs text-muted-foreground">{sp.charge.voucherHint}</p>
                </>
              ) : (
                <Row label={t.charges.amount}>
                  <Money value={c.amount} />
                </Row>
              )}
              <Row label={t.charges.adjustments}>
                <Money value={c.adjustments} />
              </Row>
              <Row label={t.charges.net}>
                <Money value={c.net} strong />
              </Row>
              <Row label={t.charges.paid}>
                <Money value={c.paid} />
              </Row>
              <Row label={t.charges.remaining}>
                <Money value={c.remaining} strong />
              </Row>
              <Row label={t.charges.accrualDate}>{ruDay(c.accrualDate)}</Row>
              <Row label={t.common.author}>{c.author?.fullName ?? 'Система (BullMQ)'}</Row>
            </dl>
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="surface">
          <CardHeader>
            <CardTitle className="text-base">{t.charges.adjustmentsTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            {c.adjustmentsList.length ? (
              <ul className="space-y-2 text-sm" data-testid="charge-adjustments">
                {c.adjustmentsList.map((a) => (
                  <li key={a.id} className="rounded-md border p-2">
                    <span className="flex flex-wrap justify-between gap-2 font-medium">
                      {a.number} · {ADJUSTMENT_KIND_LABELS[a.kind]}
                      <Money value={a.amount} />
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      <Money value={a.netBefore} /> → <Money value={a.netAfter} /> ·{' '}
                      {formatDateTime(a.createdAt)} · {a.author?.fullName ?? '—'}
                      {a.priorPeriod ? ` · ${t.charges.priorPeriod}` : ''}
                    </span>
                    <span className="block break-words">{a.reason}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t.common.none}</p>
            )}
            {c.recalculations.length ? (
              <ul className="mt-3 space-y-1 text-sm">
                {c.recalculations.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2">
                    {r.number} · {RECALC_KIND_LABELS[r.kind]}
                    <StatusBadge
                      label={RECALC_STATUS_LABELS[r.status]}
                      tone={RECALC_TONE[r.status]}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            {c.tasks.length ? (
              <div className="mt-3 text-sm">
                <p className="text-xs text-muted-foreground">{t.charges.tasks}</p>
                {c.tasks.map((task) => (
                  <Link key={task.id} to={`/tasks/${task.id}`} className="block hover:underline">
                    {task.number} · {task.title}
                  </Link>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
        <Card className="surface">
          <CardHeader>
            <CardTitle className="text-base">{t.charges.allocationsTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            {c.allocations.length ? (
              <ul className="space-y-2 text-sm" data-testid="charge-allocations">
                {c.allocations.map((a) => (
                  <li key={a.id} className={a.revokedAt ? 'text-muted-foreground' : ''}>
                    <span className="flex justify-between gap-2">
                      <span className={a.revokedAt ? 'line-through' : ''}>
                        {a.automatic
                          ? t.charges.automaticAllocation
                          : a.source === 'BALANCE'
                            ? 'Зачёт с лицевого счёта'
                            : `Оплата ${a.paymentNumber}`}{' '}
                        · {formatDateTime(a.createdAt)}
                      </span>
                      <Money value={a.amount} />
                    </span>
                    {a.revokedAt ? (
                      <span className="block text-xs">
                        {t.payments.revoked}: {a.revokeReason}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t.common.none}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Calculation({ c }: { c: ChargeDetail }) {
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const k = c.calculation;
  const mode = {
    FULL: t.charges.calcFull,
    PRORATED: t.charges.calcProrated,
    ONE_TIME: t.charges.calcOneTime,
    MANUAL: t.charges.calcManual,
    TRANSFER: t.charges.calcTransfer,
    TRIAL: t.charges.calcTrial,
  }[k.mode];
  return (
    <div className="space-y-3 text-sm" data-testid="charge-calculation">
      <p className="font-medium">{mode}</p>
      {k.partialFirst ? (
        <section
          className="space-y-1.5 rounded-md border border-sky-200 bg-sky-50 p-3 text-sky-950"
          aria-label={sp.charge.partialFirst.title}
          data-testid="charge-partial-first"
        >
          <h4 className="font-medium">{sp.charge.partialFirst.title}</h4>
          <p className="text-xs">{sp.charge.partialFirst.text}</p>
          <dl className="space-y-1">
            <Row label={sp.charge.partialFirst.trigger}>
              {sp.charge.triggers[k.partialFirst.trigger]}
            </Row>
            <Row label={sp.charge.partialFirst.from}>{ruDay(k.partialFirst.from)}</Row>
            {k.partialFirst.k !== null && k.partialFirst.n !== null ? (
              <Row label={sp.charge.partialFirst.kn}>
                {k.partialFirst.k} / {k.partialFirst.n}
              </Row>
            ) : null}
            <Row label={sp.charge.partialFirst.prorated}>
              <Money value={k.partialFirst.proratedAmount} />
            </Row>
            <Row label={sp.charge.partialFirst.expected}>
              <Money value={k.partialFirst.expectedRecalc} />
            </Row>
          </dl>
        </section>
      ) : null}
      <dl className="space-y-1.5">
        <Row label={t.charges.base}>
          <Money value={k.basePrice} />
        </Row>
        {Number(k.surcharge) > 0 ? (
          <Row label="Доплата родителя">
            <Money value={k.surcharge} />
          </Row>
        ) : null}
        <Row label={t.common.period}>
          {ruDay(k.from)} — {ruDay(k.to)}
        </Row>
        {k.weekdays.length ? (
          <Row label={t.charges.weekdays}>{k.weekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')}</Row>
        ) : null}
        {k.n !== null ? (
          <>
            <Row label={t.charges.tariffLessons}>{k.tariffLessons ?? '—'}</Row>
            <Row label={t.charges.scheduleLessons}>{k.scheduleLessons}</Row>
            <Row label={t.charges.n}>{k.n}</Row>
            <Row label={t.charges.k}>{k.k}</Row>
            <Row label={t.charges.prorated}>
              <Money value={k.proratedAmount} />
            </Row>
            {k.capped ? <Row label={t.charges.capped}>✓</Row> : null}
          </>
        ) : null}
        <Row label={t.charges.beforeDiscount}>
          <Money value={k.beforeDiscount} />
        </Row>
        {k.discountType === 'NONE' ? (
          <Row label={t.charges.discount}>{t.common.none}</Row>
        ) : (
          <Row
            label={`${t.charges.discount} (${DISCOUNT_TYPE_LABELS[k.discountType as keyof typeof DISCOUNT_TYPE_LABELS] ?? k.discountType}, ${k.discountPercent}%)`}
          >
            {k.discountApplied ? (
              <Money value={`-${k.discountAmount}`} />
            ) : (
              t.charges.discountNotApplied
            )}
          </Row>
        )}
        {Number(k.voucherFunding) > 0 ? (
          <Row label={t.charges.voucher}>
            <Money value={k.voucherFunding} />
          </Row>
        ) : null}
        <Row label={t.charges.total}>
          <Money value={k.total} strong />
        </Row>
      </dl>
      {k.notes.length ? (
        <ul className="list-disc pl-5 text-xs text-muted-foreground">
          {k.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      {k.segments?.length ? (
        <div className="space-y-1" data-testid="charge-segments">
          <h4 className="text-xs font-medium">{t.charges.segmentsTitle}</h4>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[32rem] text-left text-xs">
              <caption className="sr-only">{t.charges.segmentsTitle}</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="p-2">
                    {t.charges.segFrom}
                  </th>
                  <th scope="col" className="p-2">
                    {t.charges.weekdays}
                  </th>
                  <th scope="col" className="p-2 text-right">
                    {t.charges.segLessons}
                  </th>
                  <th scope="col" className="p-2 text-right">
                    {t.charges.segPrice}
                  </th>
                  <th scope="col" className="p-2 text-right">
                    {t.charges.segAmount}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {k.segments.map((sg) => (
                  <tr key={`${sg.from}-${sg.to}-${sg.conditionId ?? ''}`}>
                    <td className="p-2">
                      {ruDay(sg.from)} — {ruDay(sg.to)}
                    </td>
                    <td className="p-2">{sg.weekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')}</td>
                    <td className="p-2 text-right tabular-nums">
                      {sg.lessons} / {sg.lessonsInMonth}
                    </td>
                    <td className="p-2 text-right">
                      <Money value={sg.monthlyPrice} />
                    </td>
                    <td className="p-2 text-right">
                      <Money value={sg.amount} strong />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <div className="grid gap-2 border-t pt-3 sm:grid-cols-2">
        {c.condition ? (
          <p className="text-xs text-muted-foreground">
            {t.charges.condition}: v{c.condition.version} с {ruDay(c.condition.validFrom)} ·{' '}
            {TARIFF_CATEGORY_LABELS[c.service.category]} · итог {c.condition.finalPrice}
          </p>
        ) : null}
        {c.priceVersion ? (
          <p className="text-xs text-muted-foreground">
            {t.charges.priceVersion}: {c.priceVersion.amount} с{' '}
            {ruDay(c.priceVersion.effectiveFrom)} ({c.priceVersion.scope})
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ChargeActions({ c }: { c: ChargeDetail }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [kind, setKind] = useState<'CORRECTION' | 'WRITE_OFF' | null>(null);
  return (
    <>
      {can(PERMISSIONS.FINANCE_RECALC_APPROVE) ? (
        <Button variant="outline" onClick={() => setKind('CORRECTION')}>
          {t.charges.correct}
        </Button>
      ) : null}
      {can(PERMISSIONS.FINANCE_DEBT_WRITE_OFF) && Number(c.remaining) > 0 ? (
        <Button variant="outline" onClick={() => setKind('WRITE_OFF')}>
          {t.charges.writeOff}
        </Button>
      ) : null}
      <Dialog open={kind !== null} onOpenChange={(o) => !o && setKind(null)}>
        <DialogContent>
          {kind ? <AdjustForm key={kind} c={c} kind={kind} onDone={() => setKind(null)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AdjustForm({
  c,
  kind,
  onDone,
}: {
  c: ChargeDetail;
  kind: 'CORRECTION' | 'WRITE_OFF';
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [requestKey] = useState(newRequestKey);
  const [amount, setAmount] = useState(kind === 'WRITE_OFF' ? c.remaining : '');
  const [direction, setDirection] = useState<'DECREASE' | 'INCREASE'>('DECREASE');
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      financeApi.adjustCharge(c.id, { kind, amount, direction, reason, requestKey }),
    onSuccess: () => {
      toast.success(t.charges.adjusted);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {kind === 'WRITE_OFF' ? t.charges.writeOffTitle : t.charges.correctTitle}
        </DialogTitle>
        <DialogDescription>
          {kind === 'WRITE_OFF' ? t.charges.writeOffText : t.charges.closed}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        {kind === 'CORRECTION' ? (
          <div className="flex gap-2">
            {(['DECREASE', 'INCREASE'] as const).map((d) => (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={direction === d ? 'default' : 'outline'}
                onClick={() => setDirection(d)}
              >
                {d === 'DECREASE' ? t.charges.decrease : t.charges.increase}
              </Button>
            ))}
          </div>
        ) : null}
        <Field id="adj-amount" label={`${t.common.amount}, ₸`}>
          <MoneyInput id="adj-amount" value={amount} onChange={setAmount} />
        </Field>
        <Field id="adj-reason" label={`${t.common.reason} *`}>
          <Textarea
            id="adj-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!isMoney(amount) || !reason.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {t.common.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}
