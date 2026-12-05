import { PERMISSIONS, type MassRecalcPreview, type TariffDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';
import { Field, Money } from './finance-ui';
import { ruDay, useFinanceMessages } from './finance-utils';

function nextMonthStart(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

/**
 * Массовый перерасчёт действующих привязок тарифа (ТЗ 2.2.1): отдельная операция по праву
 * `finance.tariffs.mass_recalc`, предварительный расчёт, подтверждение, журнал.
 */
export function MassRecalcSection({ tariff }: { tariff: TariffDetail }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const allowed = can(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC);
  const history = useQuery({
    queryKey: ['finance', 'mass', tariff.id],
    queryFn: () => financeApi.massHistory(tariff.id),
    enabled: allowed || can(PERMISSIONS.TARIFFS_READ),
  });
  return (
    <section className="surface space-y-3 p-4 sm:p-5" aria-label={t.mass.title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t.mass.title}</h2>
        {allowed ? (
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t.mass.title}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t.mass.text}</p>
      <h3 className="text-sm font-medium">{t.mass.history}</h3>
      {history.data?.length ? (
        <ul className="space-y-1 text-sm">
          {history.data.map((h) => (
            <li key={h.id}>
              С {ruDay(h.effectiveFrom)} · {t.mass.affected(h.services, h.children)} · {h.reason} ·{' '}
              <span className="text-muted-foreground">
                {h.author?.fullName} · {formatDateTime(h.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t.common.none}</p>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t.mass.title}</DialogTitle>
            <DialogDescription>{t.mass.text}</DialogDescription>
          </DialogHeader>
          {open ? <MassForm tariff={tariff} onDone={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function MassForm({ tariff, onDone }: { tariff: TariffDetail; onDone: () => void }) {
  const t = useFinanceMessages();
  const qc = useQueryClient();
  const [requestKey] = useState(newRequestKey);
  const [versionId, setVersionId] = useState('');
  const [from, setFrom] = useState(nextMonthStart(todayInAlmaty()));
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<MassRecalcPreview | null>(null);
  const calc = useMutation({
    mutationFn: () =>
      financeApi.massPreview(tariff.id, { priceVersionId: versionId, effectiveFrom: from }),
    onSuccess: setPreview,
    onError: (e) => toast.error(toApiError(e).message),
  });
  const apply = useMutation({
    mutationFn: () =>
      financeApi.massApply(tariff.id, {
        priceVersionId: versionId,
        effectiveFrom: from,
        reason,
        expectedServices: preview!.services,
        requestKey,
      }),
    onSuccess: () => {
      toast.success(t.mass.applied);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      void qc.invalidateQueries({ queryKey: ['tariffs'] });
      onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <>
      <div className="space-y-3 text-sm">
        <FieldSelect
          label={t.mass.version}
          value={versionId}
          onChange={(v) => {
            setVersionId(v);
            setPreview(null);
          }}
          options={tariff.priceVersions.map((v) => ({
            value: v.id,
            label: `${v.amount} ₸ с ${ruDay(v.effectiveFrom)} · ${v.scope}`,
          }))}
        />
        <Field id="mass-from" label={t.mass.from} hint="Первое число будущего месяца">
          <Input
            id="mass-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPreview(null);
            }}
          />
        </Field>
        <Button
          variant="outline"
          disabled={!versionId || calc.isPending}
          onClick={() => calc.mutate()}
        >
          {t.mass.preview}
        </Button>
        {preview ? (
          <div className="space-y-2 rounded-md border p-3" data-testid="mass-preview">
            <p className="font-medium">{t.mass.affected(preview.services, preview.children)}</p>
            <ul className="max-h-48 space-y-1 overflow-y-auto">
              {preview.rows.map((r) => (
                <li key={r.serviceId} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {r.child.fullName} · {r.branch.name}
                  </span>
                  <span>
                    <Money value={r.oldFinal} /> → <Money value={r.newFinal} strong />
                  </span>
                </li>
              ))}
            </ul>
            {preview.skipped.length ? (
              <p className="text-xs text-muted-foreground">
                {t.mass.skipped(preview.skipped.length)}:{' '}
                {[...new Set(preview.skipped.map((s) => s.reason))].join('; ')}
              </p>
            ) : null}
            <Field id="mass-reason" label={`${t.mass.reason} *`}>
              <Textarea
                id="mass-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          disabled={!preview || !preview.services || !reason.trim() || apply.isPending}
          onClick={() => apply.mutate()}
        >
          {t.mass.apply}
        </Button>
      </DialogFooter>
    </>
  );
}
