import { ROYALTY_MODEL_LABELS, type RoyaltyDetailView } from '@izumrud/shared';
import { InfoRow } from '@/components/franchise/FranchiseBits';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney, formatPercent } from '@/shared/lib/format';

/** Разложение расчёта: фиксированная и процентная части, база, ставка, версия пакета (снимок расчёта). */
export function RoyaltyBreakdown({ row }: { row: RoyaltyDetailView }) {
  const t = useMessages().roy.detail;
  const c = row.calculation;
  const pv = c.packageVersion;
  return (
    <dl className="divide-y" data-testid="royalty-breakdown">
      <InfoRow label={t.model}>{ROYALTY_MODEL_LABELS[row.model]}</InfoRow>
      <InfoRow label={t.packageVersion}>
        {pv.packageName} · v{pv.version}
      </InfoRow>
      {pv.royaltyStartDate ? (
        <InfoRow label={t.royaltyStart}>{formatDate(pv.royaltyStartDate)}</InfoRow>
      ) : null}
      {pv.paymentTermDays !== null ? (
        <InfoRow label={t.paymentTerm}>{pv.paymentTermDays}</InfoRow>
      ) : null}
      <InfoRow label={t.fixedPart}>
        <span className="tabular-nums">{formatMoney(row.fixedPart)}</span>
      </InfoRow>
      {row.percent !== null ? (
        <InfoRow label={t.percent}>
          <span className="tabular-nums">{formatPercent(row.percent)}</span>
        </InfoRow>
      ) : null}
      <InfoRow label={t.percentPart}>
        <span className="tabular-nums">{formatMoney(row.percentPart)}</span>
      </InfoRow>
      {c.base ? (
        <>
          <InfoRow label={t.base}>
            <span className="tabular-nums">{formatMoney(row.baseAmount)}</span>
          </InfoRow>
          <InfoRow label={t.baseApplied}>
            <span className="tabular-nums">{formatMoney(c.base.appliedToMain)}</span>
          </InfoRow>
          <InfoRow label={t.baseReleased}>
            <span className="tabular-nums">{formatMoney(c.base.releasedFromMain)}</span>
          </InfoRow>
          <InfoRow label={t.baseNet}>
            <span className="tabular-nums">{formatMoney(c.base.net)}</span>
          </InfoRow>
          <InfoRow label={t.baseRefundsInfo}>
            <span className="tabular-nums">{formatMoney(c.base.refundsDoneInfo)}</span>
          </InfoRow>
          <InfoRow label={t.methodology}>
            <span className="text-xs text-muted-foreground">
              {t.baseAllocations(c.base.allocationsApplied, c.base.allocationsReleased)}
            </span>
          </InfoRow>
        </>
      ) : (
        <InfoRow label={t.base}>{t.noBase}</InfoRow>
      )}
      <InfoRow label={t.formula}>
        <span className="break-words">{c.formula}</span>
      </InfoRow>
    </dl>
  );
}
