import { PERMISSIONS, WEEKDAY_SHORT } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { Money } from './finance-ui';
import { ruDay, useFinanceMessages } from './finance-utils';

/**
 * Перевод в середине месяца (ТЗ 2.1.13): части месяца по занятиям (Замечания 30.11, 1.1; Q-CF-03/04).
 * Сумма не проводится автоматически — заявление уходит на согласование (Q-FIN-02).
 */
export function TransferRecalcBlock({ transferId }: { transferId: string }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['finance', 'transfer', transferId],
    queryFn: () => financeApi.transferPreview(transferId),
    enabled: can(PERMISSIONS.FINANCE_READ),
  });
  const create = useMutation({
    mutationFn: () => financeApi.transferRecalc(transferId),
    onSuccess: () => {
      toast.success(t.recalcs.created);
      void qc.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  if (q.error) {
    return (
      <p role="alert" className="mt-2 text-xs text-destructive">
        {t.transfer.loadError}: {toApiError(q.error).message}
      </p>
    );
  }
  const p = q.data;
  if (!p) return null;
  const parts = [
    ...(p.before ? [{ key: 'before', label: t.transfer.before, part: p.before }] : []),
    { key: 'after', label: t.transfer.after, part: p.after },
  ];
  return (
    <div
      className="mt-2 min-w-0 space-y-2 rounded-lg border border-amber-200 p-2 text-xs"
      data-testid="transfer-recalc"
    >
      <p className="font-medium">{t.transfer.title}</p>
      <p className="text-amber-800">{p.ruleNotice}</p>
      <ul className="space-y-1.5">
        {parts.map(({ key, label, part }) => (
          <li key={key} className="rounded-md bg-muted/40 p-1.5" data-testid={`transfer-${key}`}>
            <span className="font-medium">{label}</span>: {ruDay(part.from)}–{ruDay(part.to)} ·{' '}
            {t.transfer.lessonsPart(part.lessons, part.lessonsInMonth)} ×{' '}
            <Money value={part.monthlyPrice} /> = <Money value={part.amount} strong />
            <span className="block text-muted-foreground">
              {part.weekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')}
            </span>
          </li>
        ))}
      </ul>
      {p.sameTariff ? <p className="text-muted-foreground">{t.transfer.sameTariff}</p> : null}
      <p>
        {t.transfer.total}: <Money value={p.total} strong />
        {p.charged ? (
          <>
            {' '}
            · {t.transfer.charged}: <Money value={p.charged.net} /> · {t.transfer.difference}:{' '}
            <Money value={p.difference} strong />
          </>
        ) : null}
      </p>
      <p className="text-muted-foreground">{p.ruleSource}</p>
      <details className="text-muted-foreground" data-testid="transfer-legacy">
        <summary className="cursor-pointer">{t.transfer.legacy}</summary>
        <p className="mt-1">
          {t.transfer.legacyTotal}: <Money value={p.legacyDaysRule.total} /> ·{' '}
          {t.transfer.legacyCap}: <Money value={p.legacyDaysRule.cap} />
          {p.legacyDaysRule.capped ? ` (${t.transfer.legacyCapped})` : ''}
        </p>
        <p>{p.legacyDaysRule.source}</p>
      </details>
      {p.alreadyPosted ? (
        <p className="text-emerald-700">{t.transfer.posted}</p>
      ) : p.charged && p.difference !== '0.00' && can(PERMISSIONS.FINANCE_RECALC_REQUEST) ? (
        <Button
          size="sm"
          variant="outline"
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          {t.transfer.create}
        </Button>
      ) : null}
    </div>
  );
}
