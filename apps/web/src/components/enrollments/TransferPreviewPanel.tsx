import type { TransferPreview } from '@izumrud/shared';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatMoney } from '@/shared/lib/format';

const utc = { timeZone: 'UTC' } as const;

function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}

function Side({
  label,
  side,
}: {
  label: string;
  side: Pick<TransferPreview['from'], 'branch' | 'group' | 'coach' | 'tariff' | 'finalPrice'>;
}) {
  return (
    <div className="min-w-0 space-y-0.5 rounded-xl border p-3 text-sm">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="font-medium break-words">{side.group?.name ?? '—'}</p>
      <p className="text-muted-foreground">
        {side.branch.name}
        {side.coach ? ` · ${side.coach.fullName}` : ''}
      </p>
      <p className="text-muted-foreground">
        {side.tariff.name}
        {side.finalPrice !== null ? ` · ${formatMoney(side.finalPrice)}` : ''}
      </p>
    </div>
  );
}

/**
 * Предпросмотр перевода (ПР4): что было и что станет, суммы до и после даты перевода, доплата или
 * остаток. Только чтение — ничего не сохраняется; суммы приходят с сервера при праве finance.read.
 */
export function TransferPreviewPanel({
  preview,
  loading,
  error,
  onRetry,
}: {
  preview: TransferPreview | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const m = useMessages().mop.transfer;

  if (error) {
    return (
      <div
        role="alert"
        className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        data-testid="transfer-preview-error"
      >
        <p className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {m.error}: {toApiError(error).message}
          </span>
        </p>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {m.retry}
        </Button>
      </div>
    );
  }
  if (!preview) {
    return (
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        role="status"
        data-testid="transfer-preview-loading"
      >
        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {loading ? m.loading : m.pickDate}
      </p>
    );
  }

  const money = preview.moneyVisible;
  const part = (p: NonNullable<TransferPreview['before']>, label: string) => (
    <li
      className="flex flex-wrap items-baseline justify-between gap-x-3"
      data-testid="preview-part"
    >
      <span>
        <span className="font-medium">{label}</span>{' '}
        <span className="text-muted-foreground">
          {formatDate(p.from, utc)} — {formatDate(p.to, utc)} ·{' '}
          {fill(m.lessons, { n: p.lessons, total: p.lessonsInMonth })}
          {p.group ? ` · ${p.group.name}` : ''}
        </span>
      </span>
      {money && p.amount !== null ? (
        <span className="font-semibold tabular-nums">{formatMoney(p.amount)}</span>
      ) : null}
    </li>
  );

  return (
    <section
      aria-label={m.previewTitle}
      aria-busy={loading}
      className="space-y-3 rounded-xl border bg-muted/30 p-3"
      data-testid="transfer-preview"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {m.previewTitle}
        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
      </h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <Side label={m.oldGroup} side={preview.from} />
        <Side label={m.newGroup} side={preview.to} />
      </div>
      <ul className="space-y-1 text-sm">
        {preview.before
          ? part(preview.before, fill(m.before, { date: formatDate(preview.transferDate, utc) }))
          : null}
        {part(preview.after, fill(m.after, { date: formatDate(preview.transferDate, utc) }))}
      </ul>
      {money ? (
        <dl className="space-y-1 border-t pt-2 text-sm">
          {preview.from.finalPrice !== null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{m.originalPrice}</dt>
              <dd className="tabular-nums">{formatMoney(preview.from.finalPrice)}</dd>
            </div>
          ) : null}
          {preview.difference === null ? (
            <p className="text-muted-foreground" data-testid="preview-not-charged">
              {m.notCharged}
            </p>
          ) : preview.toPay !== null && Number(preview.toPay) > 0 ? (
            <div className="flex justify-between gap-3 font-semibold" data-testid="preview-topay">
              <dt>{m.toPay}</dt>
              <dd className="tabular-nums">{formatMoney(preview.toPay)}</dd>
            </div>
          ) : preview.remainder !== null && Number(preview.remainder) > 0 ? (
            <div
              className="flex justify-between gap-3 font-semibold"
              data-testid="preview-remainder"
            >
              <dt>{m.remainder}</dt>
              <dd className="tabular-nums">{formatMoney(preview.remainder)}</dd>
            </div>
          ) : (
            <p className="text-muted-foreground">{m.noDifference}</p>
          )}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="preview-money-hidden">
          {m.moneyHidden}
        </p>
      )}
      {preview.ruleNotice ? (
        <p className="text-xs text-muted-foreground">
          {fill(m.ruleNotice, { text: preview.ruleNotice })}
        </p>
      ) : null}
    </section>
  );
}
