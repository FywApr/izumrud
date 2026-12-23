import {
  ROYALTY_STATUS_LABELS,
  PERMISSIONS,
  type RoyaltyDetailView,
  type RoyaltyPaymentView,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { InfoRow } from '@/components/franchise/FranchiseBits';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { royaltyApi } from '@/shared/api/royalty-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { RoyaltyBreakdown } from './RoyaltyBreakdown';
import { AdjustDialog, PaymentDialog, ReverseDialog } from './RoyaltyDialogs';
import { ROYALTY_STATUS_TONE, isZeroMoney, monthLabel, royaltyKeys } from './royalty-utils';
import { useState } from 'react';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function PaymentsList({
  accrual,
  canReverse,
  onReverse,
}: {
  accrual: RoyaltyDetailView;
  canReverse: boolean;
  onReverse: (p: RoyaltyPaymentView) => void;
}) {
  const t = useMessages().roy.detail;
  if (accrual.payments.length === 0)
    return <p className="text-sm text-muted-foreground">{t.noPayments}</p>;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <caption className="sr-only">{t.paymentsCaption}</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.cols.date}
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              {t.cols.amount}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.cols.comment}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.cols.author}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {t.cols.state}
            </th>
            <th scope="col" className="px-3 py-2">
              <span className="sr-only">{t.cols.actions}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {accrual.payments.map((p) => {
            const isReversal = p.reversesId !== null;
            return (
              <tr key={p.id} data-testid={`royalty-payment-${p.id}`}>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(p.paidOn)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatMoney(p.amount)}
                </td>
                <td className="min-w-40 px-3 py-2 break-words">
                  {isReversal
                    ? `${t.reversal}: ${p.reason ?? ''}`
                    : [p.method, p.comment].filter(Boolean).join(' · ') || '—'}
                </td>
                <td className="px-3 py-2">{p.createdBy?.fullName ?? '—'}</td>
                <td className="px-3 py-2">
                  {isReversal ? (
                    <StatusBadge label={t.reversal} tone="neutral" />
                  ) : p.reversed ? (
                    <StatusBadge label={t.reversed} tone="neutral" />
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right">
                  {canReverse && !isReversal && !p.reversed ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`${t.reverse}: ${formatMoney(p.amount)} ${formatDate(p.paidOn)}`}
                      onClick={() => onReverse(p)}
                    >
                      {t.reverse}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Body({ id }: { id: string }) {
  const m = useMessages();
  const t = m.roy.detail;
  const { can } = useAuth();
  const [payOpen, setPayOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [reversing, setReversing] = useState<RoyaltyPaymentView | null>(null);
  const q = useQuery({ queryKey: royaltyKeys.detail(id), queryFn: () => royaltyApi.get(id) });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError || !q.data)
    return <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />;
  const a = q.data;
  const canPay = can(PERMISSIONS.ROYALTY_PAYMENTS_MANAGE);
  const canAdjust = can(PERMISSIONS.ROYALTY_ADJUST);
  const hasDebt = !isZeroMoney(a.debt) && !a.debt.startsWith('-');
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={ROYALTY_STATUS_LABELS[a.status]} tone={ROYALTY_STATUS_TONE[a.status]} />
        {a.overdue ? <StatusBadge label={m.roy.flags.overdue} tone="danger" /> : null}
        {a.adjusted ? <StatusBadge label={m.roy.flags.adjusted} tone="info" /> : null}
        <div className="ml-auto flex flex-wrap gap-2">
          {canPay && hasDebt ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setPayOpen(true)}
              data-testid="royalty-pay"
            >
              {t.pay}
            </Button>
          ) : null}
          {canAdjust ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setAdjustOpen(true)}
              data-testid="royalty-adjust"
            >
              {t.adjust}
            </Button>
          ) : null}
        </div>
      </div>

      <Section title={t.sectionSummary}>
        <dl className="divide-y">
          <InfoRow label={t.organization}>
            <Link
              to={`/franchise/${a.organization.id}`}
              className="font-medium hover:text-primary hover:underline"
            >
              {a.organization.name}
            </Link>
          </InfoRow>
          <InfoRow label={t.month}>{monthLabel(a.month)}</InfoRow>
          <InfoRow label={t.accrued}>
            <span className="tabular-nums">{formatMoney(a.accrued)}</span>
          </InfoRow>
          <InfoRow label={t.adjustments}>
            <span className="tabular-nums">{formatMoney(a.adjustments)}</span>
          </InfoRow>
          <InfoRow label={t.total}>
            <span className="font-semibold tabular-nums">{formatMoney(a.total)}</span>
          </InfoRow>
          <InfoRow label={t.paid}>
            <span className="tabular-nums">{formatMoney(a.paid)}</span>
          </InfoRow>
          <InfoRow label={t.debt}>
            <span className="font-semibold tabular-nums">{formatMoney(a.debt)}</span>
          </InfoRow>
          <InfoRow label={t.due}>{a.dueDate ? formatDate(a.dueDate) : t.noDue}</InfoRow>
          <InfoRow label={t.createdAt}>{formatDateTime(a.createdAt)}</InfoRow>
        </dl>
      </Section>

      <Section title={t.sectionCalc}>
        <RoyaltyBreakdown row={a} />
      </Section>

      <Section title={t.sectionPayments}>
        <PaymentsList accrual={a} canReverse={canPay} onReverse={setReversing} />
      </Section>

      <Section title={t.sectionAdjustments}>
        {a.adjustmentsHistory.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noAdjustments}</p>
        ) : (
          <ol className="divide-y rounded-lg border" aria-label={t.adjustmentsCaption}>
            {a.adjustmentsHistory.map((j) => (
              <li key={j.id} className="space-y-0.5 px-3 py-2 text-sm">
                <p className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="tabular-nums">{formatMoney(j.amount)}</strong>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(j.createdAt)} · {j.createdBy?.fullName ?? '—'}
                  </span>
                </p>
                <p className="break-words text-muted-foreground">{j.reason}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <p className="text-xs text-muted-foreground">{t.immutableNote}</p>

      {payOpen ? <PaymentDialog accrual={a} onOpenChange={setPayOpen} /> : null}
      {adjustOpen ? <AdjustDialog accrual={a} onOpenChange={setAdjustOpen} /> : null}
      {reversing ? (
        <ReverseDialog
          accrualId={id}
          payment={reversing}
          onOpenChange={(o) => !o && setReversing(null)}
        />
      ) : null}
    </div>
  );
}

/** Карточка начисления: расчёт, оплаты, корректировки. Состояние (id) хранится в URL владельцем. */
export function RoyaltyDetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const m = useMessages();
  const t = m.roy.detail;
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-2 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{t.title}</SheetTitle>
          <SheetDescription>{m.roy.methodNote}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {id ? <Body key={id} id={id} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
