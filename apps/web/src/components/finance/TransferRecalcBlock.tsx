import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { Money } from './finance-ui';
import { ruDay, useFinanceMessages } from './finance-utils';

/**
 * Перевод в середине месяца (ТЗ 2.1.13): предпросмотр по правилу актуальной редакции (Google Docs).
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
  const p = q.data;
  if (!p) return null;
  return (
    <div
      className="mt-2 space-y-1 rounded-lg border border-amber-200 p-2 text-xs"
      data-testid="transfer-recalc"
    >
      <p className="font-medium">{t.transfer.title}</p>
      <p className="text-amber-800">{p.ruleNotice}</p>
      {p.before ? (
        <p>
          {t.transfer.before}: {ruDay(p.before.from)}–{ruDay(p.before.to)} ({p.before.days} дн.) ·{' '}
          <Money value={p.before.amount} />
        </p>
      ) : null}
      <p>
        {t.transfer.after}: {ruDay(p.after.from)}–{ruDay(p.after.to)} ({p.after.days} дн.) ·{' '}
        <Money value={p.after.amount} />
      </p>
      <p>
        {t.transfer.cap}: <Money value={p.cap} /> · {t.transfer.total}:{' '}
        <Money value={p.total} strong />
        {p.charged ? (
          <>
            {' '}
            · {t.transfer.charged}: <Money value={p.charged.net} /> · {t.transfer.difference}:{' '}
            <Money value={p.difference} strong />
          </>
        ) : null}
      </p>
      <p className="text-muted-foreground">{p.ruleSource}</p>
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
