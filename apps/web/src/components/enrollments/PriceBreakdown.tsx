import { DISCOUNT_TYPE_LABELS, MEDICAL_STATUS_LABELS, type QuoteResult } from '@izumrud/shared';
import { AlertTriangle, HeartPulse, Loader2, ReceiptText, UserCog } from 'lucide-react';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';
import { SaleTypeBadge } from './badges';
import { slotsSummary } from './schedule';

interface PriceBreakdownProps {
  quote: QuoteResult | null | undefined;
  loading?: boolean;
  error?: string | null;
  placeholder?: string;
}

/** Было/стало: цена по тарифу, скидка, доплата и итог (расчёт сервера, ТЗ 2.1.11). */
export function PriceBreakdown({ quote, loading, error, placeholder }: PriceBreakdownProps) {
  const m = useMessages().en;
  const v2 = m.v2;
  const row = (label: string, value: string, strong = false) => (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className={strong ? 'font-semibold' : 'text-muted-foreground'}>{label}</dt>
      <dd className={strong ? 'text-xl font-bold tabular-nums' : 'font-medium tabular-nums'}>
        {value}
      </dd>
    </div>
  );
  return (
    <section className="surface p-4 sm:p-5" aria-label={m.quote.title} aria-live="polite">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2.5 text-base font-semibold">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
            <ReceiptText className="size-4.5" aria-hidden />
          </span>
          {m.quote.title}
        </h3>
        {loading ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            {m.quote.calculating}
          </span>
        ) : null}
      </header>
      {error ? (
        <p
          className="flex items-start gap-2 rounded-xl bg-destructive/10 p-3 text-sm text-destructive"
          role="alert"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      ) : !quote ? (
        <p className="text-sm text-muted-foreground">{placeholder ?? m.form.stepsMissing}</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2">
            <span className="text-sm text-muted-foreground">{m.form.saleType}</span>
            <SaleTypeBadge saleType={quote.saleType} />
          </div>
          <div className="mb-3 space-y-1.5 text-sm" data-testid="quote-context">
            {/* ТЗ 2.1.28: меддопуск — только предупреждение, оформление не блокирует. */}
            <p
              className={
                quote.medical.status === 'CLEARED'
                  ? 'flex items-start gap-2 text-muted-foreground'
                  : 'flex items-start gap-2 text-amber-700'
              }
            >
              <HeartPulse className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {v2.medicalTitle}: {MEDICAL_STATUS_LABELS[quote.medical.status]}
              </span>
            </p>
            {quote.saleType === 'RENEWAL' || quote.saleType === 'RETURNING_CLIENT' ? (
              <p className="flex items-start gap-2 text-muted-foreground">
                <UserCog className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  {v2.responsible}:{' '}
                  {quote.responsibleAdmin ? (
                    <span className="font-medium text-foreground">
                      {quote.responsibleAdmin.fullName}
                    </span>
                  ) : (
                    <span className="text-amber-700">{v2.responsibleMissing}</span>
                  )}
                </span>
              </p>
            ) : null}
            {/* Категория тренера — только если она определяет цену тарифа (индив./доп.). */}
            {quote.coachCategory ? (
              <p className="text-muted-foreground" data-testid="quote-coach-category">
                {m.cf.coachCategoryShown}: {quote.coachCategory.name}
              </p>
            ) : null}
            {quote.paymentType !== 'REGULAR' ? (
              <p className="text-muted-foreground" data-testid="quote-payment-type">
                {m.cf.paymentTypeLabel}:{' '}
                <span className="font-medium text-foreground">
                  {m.cf.paymentTypes[quote.paymentType]}
                </span>
              </p>
            ) : null}
            {quote.slots.length > 0 ? (
              <p className="text-muted-foreground" data-testid="quote-slots">
                {m.form.days}:{' '}
                <span className="font-medium text-foreground">{slotsSummary(quote.slots)}</span>
              </p>
            ) : null}
          </div>
          <dl className="divide-y divide-border/60 text-sm">
            {row(m.quote.base, formatMoney(quote.basePrice))}
            {quote.discountType !== 'NONE'
              ? row(
                  `${m.quote.discount}: ${DISCOUNT_TYPE_LABELS[quote.discountType]} (${Number(quote.discountPercent)}%)`,
                  `− ${formatMoney(quote.discountAmount)}`,
                )
              : null}
            {Number(quote.surchargeAmount) > 0
              ? row(m.quote.surcharge, `+ ${formatMoney(quote.surchargeAmount)}`)
              : null}
            {row(m.quote.final, formatMoney(quote.finalPrice), true)}
            {Number(quote.voucherFundingAmount) > 0 ? (
              <>
                {row(m.quote.voucher, formatMoney(quote.voucherFundingAmount))}
                {row(m.quote.parent, formatMoney(quote.parentAmount))}
              </>
            ) : null}
            {quote.discountValidUntil
              ? row(m.quote.promoUntil, formatDate(quote.discountValidUntil, { timeZone: 'UTC' }))
              : null}
            {row(m.cf.endOfPeriod, formatDate(quote.plannedEndDate, { timeZone: 'UTC' }))}
          </dl>
          {quote.notes.length ? (
            <ul
              className="mt-3 space-y-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-800"
              aria-label={m.cf.notes}
              data-testid="quote-notes"
            >
              {quote.notes.map((note) => (
                <li key={note}>• {note}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">{m.quote.priceFixed}</p>
        </>
      )}
    </section>
  );
}
