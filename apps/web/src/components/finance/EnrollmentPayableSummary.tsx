import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { toApiError } from '@/shared/api/errors';
import { financeApi } from '@/shared/api/finance-api';
import { Money } from './finance-ui';
import { monthLabel, useFinanceMessages } from './finance-utils';

/**
 * «К оплате» при оформлении абонемента (Замечания 30.11, 1.1): родитель платит полную цену,
 * начисление месяца считается по занятиям, разница остаётся на лицевом счёте. Только показ —
 * оплата создаётся отдельной операцией. Все суммы приходят строками с сервера.
 */
export function EnrollmentPayableSummary({ serviceId }: { serviceId: string }) {
  const t = useFinanceMessages();
  const q = useQuery({
    queryKey: ['finance', 'payable', serviceId],
    queryFn: () => financeApi.payable(serviceId),
    enabled: Boolean(serviceId),
  });
  if (q.isLoading) {
    return <Skeleton className="h-24 w-full" aria-label={t.common.loading} />;
  }
  if (q.error || !q.data) {
    return (
      <p
        role="alert"
        className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      >
        {t.payable.loadError}
        {q.error ? `: ${toApiError(q.error).message}` : ''}
      </p>
    );
  }
  const p = q.data;
  return (
    <section
      className="min-w-0 space-y-2 rounded-lg border p-3 text-sm"
      aria-label={t.payable.title}
      data-testid="enrollment-payable"
    >
      <h3 className="font-medium">{t.payable.title}</h3>
      <dl className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{t.payable.fullPrice}</dt>
          <dd>
            <Money value={p.fullPrice} strong />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">
            {t.payable.monthCharge}
            {p.mode ? (
              <span className="block text-xs">
                {monthLabel(p.month)} · {t.payable.modes[p.mode]}
              </span>
            ) : null}
          </dt>
          <dd>{p.monthCharge === null ? t.payable.noCharge : <Money value={p.monthCharge} />}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{t.payable.remainder}</dt>
          <dd>
            <Money value={p.expectedBalanceRemainder} strong />
          </dd>
        </div>
      </dl>
      {p.autoOffsetNextMonth ? (
        <p className="text-xs text-muted-foreground">{t.payable.autoOffset}</p>
      ) : null}
    </section>
  );
}
