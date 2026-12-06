import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { Field, Money } from './finance-ui';
import { ruDay, useFinanceMessages } from './finance-utils';

/**
 * Зачёт оплаты платного пробного в абонемент (Замечания 30.11, 1.5). Один раз на ребёнка.
 * После окна зачёт возможен только по праву `finance.trial_offset.late` и с причиной.
 * Ничего не показывает, если зачитывать нечего.
 */
export function TrialOffsetBlock({ childId, serviceId }: { childId: string; serviceId: string }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const qc = useQueryClient();
  const [requestKey] = useState(newRequestKey);
  const [reason, setReason] = useState('');
  const q = useQuery({
    queryKey: ['finance', 'trial-offset', childId],
    queryFn: () => financeApi.trialCandidate(childId),
    enabled: Boolean(childId),
  });
  const candidate = q.data;
  const apply = useMutation({
    mutationFn: () =>
      financeApi.trialOffset({
        trialBookingId: candidate!.trialBookingId,
        serviceId,
        requestKey,
        ...(candidate!.late ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (r) => {
      toast.success(r.duplicate ? t.trialOffset.appliedDuplicate : t.trialOffset.applied);
      void qc.invalidateQueries({ queryKey: ['finance'] });
    },
    // Ключ сохраняется: повтор после сбоя сети идемпотентен (duplicate: true).
    onError: (e) => toast.error(toApiError(e).message),
  });

  if (q.isLoading) return null;
  if (q.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t.trialOffset.loadError}: {toApiError(q.error).message}
      </p>
    );
  }
  if (!candidate) return null;
  if (apply.isSuccess) {
    return (
      <p
        role="status"
        className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        data-testid="trial-offset-done"
      >
        {apply.data.duplicate ? t.trialOffset.appliedDuplicate : t.trialOffset.applied}:{' '}
        <Money value={apply.data.amount} />
        {Number(apply.data.toBalance) > 0 ? (
          <> · {t.trialOffset.toBalance(apply.data.toBalance)}</>
        ) : null}
      </p>
    );
  }
  const canApply =
    !candidate.late || (candidate.canApplyLate && can(PERMISSIONS.FINANCE_TRIAL_OFFSET_LATE));
  const reasonOk = !candidate.late || reason.trim().length > 0;
  return (
    <section
      className="min-w-0 space-y-2 rounded-lg border p-3 text-sm"
      aria-label={t.trialOffset.title}
      data-testid="trial-offset"
    >
      <h3 className="font-medium">{t.trialOffset.title}</h3>
      <p>
        {t.trialOffset.line}: −<Money value={candidate.amount} strong />
      </p>
      <p className="text-xs text-muted-foreground">
        {candidate.chargeNumber} · {t.trialOffset.lesson}: {ruDay(candidate.lessonDate)} ·{' '}
        {t.trialOffset.windowEnd}: {ruDay(candidate.windowEnd)}
      </p>
      {canApply ? (
        <>
          {candidate.late ? (
            <>
              <p className="text-xs text-amber-800">{t.trialOffset.lateNotice}</p>
              <Field id="trial-offset-reason" label={`${t.trialOffset.reason} *`}>
                <Textarea
                  id="trial-offset-reason"
                  rows={2}
                  value={reason}
                  required
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
            </>
          ) : null}
          <Button
            type="button"
            size="sm"
            disabled={!reasonOk || apply.isPending}
            onClick={() => apply.mutate()}
          >
            {t.trialOffset.apply}
          </Button>
        </>
      ) : (
        <p className="text-xs text-amber-800" role="note">
          {t.trialOffset.lateExpired}
        </p>
      )}
      {apply.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {toApiError(apply.error).message}
        </p>
      ) : null}
    </section>
  );
}
