import { AlertTriangle } from 'lucide-react';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { SelfActionAlert } from '../accruals/accruals-ui';
import { classifySelfAction } from '../accruals/accruals-utils';
import { classifyPayoutConflict } from './payout-utils';

/** Ошибка операции выплаты: 409 различаются (период выплачен, превышение остатка, повтор ключа). */
export function PayoutError({ error }: { error: unknown }) {
  const m = useMessages().payPay.conflict;
  if (!error) return null;
  const self = classifySelfAction(error);
  if (self) return <SelfActionAlert kind={self} />;
  const e = toApiError(error);
  const kind = classifyPayoutConflict(error);
  const [title, text] =
    kind === 'PERIOD_PAID'
      ? [m.periodPaidTitle, m.periodPaidText]
      : kind === 'LIMIT'
        ? [m.limitTitle, m.limitText]
        : kind === 'KEY_REUSED'
          ? [m.keyTitle, m.keyText]
          : kind === 'NOT_ALLOWED'
            ? [m.notAllowedTitle, m.notAllowedText]
            : [m.otherTitle, null];
  return (
    <div
      role="alert"
      data-testid={kind ? `payout-conflict-${kind.toLowerCase()}` : 'payout-error'}
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-destructive">{title}</p>
        {text ? <p>{text}</p> : null}
        <p className="break-words text-muted-foreground">{e.message}</p>
        {e.details?.length ? (
          <ul className="list-disc pl-4 text-muted-foreground">
            {e.details.flatMap((d) => d.messages.map((x) => <li key={`${d.field}-${x}`}>{x}</li>))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
