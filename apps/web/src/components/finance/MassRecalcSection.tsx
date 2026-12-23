import { MonthField } from '@/components/common/MonthField';
import { DateField } from '@/components/common/DateField';
import {
  PERMISSIONS,
  PRICE_SCOPES,
  PRICE_SCOPE_LABELS,
  type MassRecalcPreview,
  type MassRecalcView,
  type PriceScope,
  type TariffDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/shared/auth/auth-context';
import { accessBranchesApi } from '@/shared/api/children-api';
import { tariffsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';
import { Field, Money, MoneyInput } from './finance-ui';
import { isMoney, ruDay, useFinanceMessages } from './finance-utils';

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
      {history.error ? (
        <ErrorState
          error={history.error}
          title={toApiError(history.error).status === 403 ? t.mass.noAccess : undefined}
          onRetry={
            toApiError(history.error).status === 403 ? undefined : () => void history.refetch()
          }
        />
      ) : history.data?.length ? (
        <ul className="space-y-1 text-sm">
          {history.data.map((h) => (
            <li key={h.id}>
              С {ruDay(h.effectiveFrom)}
              {h.retroactive ? ` (${t.mass.retro})` : ''} ·{' '}
              {t.mass.affected(h.services, h.children)}
              {h.adjustmentsTotal !== null ? (
                <>
                  {' '}
                  · {t.mass.adjustmentsTotal} <Money value={h.adjustmentsTotal} />
                </>
              ) : null}{' '}
              · {h.reason} ·{' '}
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
        <DialogContent className="max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-3xl">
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

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function ScopeFields({
  scope,
  city,
  branchIds,
  onChange,
}: {
  scope: PriceScope;
  city: string;
  branchIds: string[];
  onChange: (patch: { scope?: PriceScope; city?: string; branchIds?: string[] }) => void;
}) {
  const t = useFinanceMessages();
  const cities = useQuery({ queryKey: ['tariff-cities'], queryFn: tariffsApi.cities });
  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.FINANCE_TARIFFS_MASS_RECALC),
    enabled: scope === 'BRANCHES',
  });
  return (
    <div className="space-y-3">
      <FieldSelect
        label={t.mass.scope}
        value={scope}
        onChange={(v) => onChange({ scope: v as PriceScope })}
        options={PRICE_SCOPES.map((s) => ({ value: s, label: PRICE_SCOPE_LABELS[s] }))}
      />
      {scope === 'CITY' ? (
        <FieldSelect
          label={t.mass.city}
          value={city}
          onChange={(v) => onChange({ city: v })}
          placeholder={t.mass.noCities}
          options={(cities.data ?? []).map((c) => ({ value: c, label: c }))}
        />
      ) : null}
      {scope === 'BRANCHES' ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t.mass.branches}</legend>
          {(branches.data ?? []).map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={branchIds.includes(b.id)}
                onCheckedChange={(checked) =>
                  onChange({
                    branchIds: checked
                      ? [...branchIds, b.id]
                      : branchIds.filter((id) => id !== b.id),
                  })
                }
              />
              {b.name}
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}

function MassForm({ tariff, onDone }: { tariff: TariffDetail; onDone: () => void }) {
  const t = useFinanceMessages();
  const { can } = useAuth();
  const qc = useQueryClient();
  const canRetro = can(PERMISSIONS.FINANCE_PRICE_RETROACTIVE);
  const [requestKey] = useState(newRequestKey);
  const [retro, setRetro] = useState(false);
  const [versionId, setVersionId] = useState('');
  const [from, setFrom] = useState(nextMonthStart(todayInAlmaty()));
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<MassRecalcPreview | null>(null);
  const [result, setResult] = useState<MassRecalcView | null>(null);
  // поля цены задним числом
  const currentMonth = todayInAlmaty().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [amount, setAmount] = useState('');
  const [surcharge, setSurcharge] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [scope, setScope] = useState<{ scope: PriceScope; city: string; branchIds: string[] }>({
    scope: 'NETWORK',
    city: '',
    branchIds: [],
  });
  const [comment, setComment] = useState('');
  const voucher = tariff.category === 'VOUCHER_WITH_SURCHARGE';
  const categories = useQuery({
    queryKey: ['coach-categories'],
    queryFn: () => tariffsApi.coachCategories(),
    enabled: retro && tariff.priceByCoachCategory,
  });
  const reset = () => setPreview(null);
  const monthOk = MONTH_RE.test(month) && month <= currentMonth;
  const scopeOk =
    scope.scope === 'NETWORK' ||
    (scope.scope === 'CITY' && scope.city !== '') ||
    (scope.scope === 'BRANCHES' && scope.branchIds.length > 0);
  const retroValid =
    monthOk &&
    isMoney(amount) &&
    (!voucher || isMoney(surcharge)) &&
    (!tariff.priceByCoachCategory || categoryId !== '') &&
    scopeOk;
  const price = {
    amount,
    effectiveFrom: `${month}-01`,
    scope: scope.scope,
    ...(scope.scope === 'CITY' ? { city: scope.city } : {}),
    ...(scope.scope === 'BRANCHES' ? { branchIds: scope.branchIds } : {}),
    ...(tariff.priceByCoachCategory ? { coachCategoryId: categoryId } : {}),
    ...(voucher ? { surchargeAmount: surcharge } : {}),
    ...(comment.trim() ? { comment: comment.trim() } : {}),
  };
  const calc = useMutation({
    mutationFn: () =>
      retro
        ? financeApi.massPreview(tariff.id, { retroactive: true, price })
        : financeApi.massPreview(tariff.id, { priceVersionId: versionId, effectiveFrom: from }),
    onSuccess: setPreview,
    onError: (e) => toast.error(toApiError(e).message),
  });
  const apply = useMutation({
    mutationFn: () =>
      retro
        ? financeApi.massApply(tariff.id, {
            retroactive: true,
            price,
            reason: reason.trim(),
            requestKey,
            expectedServices: preview!.services,
            expectedTotal: preview!.totalDifference,
          })
        : financeApi.massApply(tariff.id, {
            priceVersionId: versionId,
            effectiveFrom: from,
            reason,
            expectedServices: preview!.services,
            requestKey,
          }),
    onSuccess: (view) => {
      toast.success(t.mass.applied);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      void qc.invalidateQueries({ queryKey: ['tariffs'] });
      if (view.retroactive) setResult(view);
      else onDone();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });

  if (result) {
    return (
      <>
        <div className="space-y-2 text-sm" role="status" data-testid="mass-result">
          <p className="font-medium">{t.mass.resultTitle}</p>
          <p>{t.mass.affected(result.services, result.children)}</p>
          {result.adjustmentsTotal !== null ? (
            <p>
              {t.mass.adjustmentsTotal}: <Money value={result.adjustmentsTotal} strong />
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button onClick={onDone}>{t.mass.close}</Button>
        </DialogFooter>
      </>
    );
  }

  const canApply =
    preview !== null &&
    (preview.services > 0 || preview.charges.length > 0) &&
    reason.trim() !== '' &&
    !apply.isPending;
  const applyButton = (
    <Button disabled={!canApply} data-testid="mass-apply">
      {t.mass.apply}
    </Button>
  );
  return (
    <>
      <div className="min-w-0 space-y-3 text-sm">
        {canRetro ? (
          <div role="radiogroup" aria-label={t.mass.modeLabel} className="flex flex-wrap gap-2">
            {[false, true].map((r) => (
              <Button
                key={String(r)}
                type="button"
                size="sm"
                role="radio"
                aria-checked={retro === r}
                variant={retro === r ? 'default' : 'outline'}
                onClick={() => {
                  setRetro(r);
                  reset();
                }}
              >
                {r ? t.mass.modeRetro : t.mass.modeForward}
              </Button>
            ))}
          </div>
        ) : null}
        {retro ? (
          <div className="space-y-3" data-testid="mass-retro-form">
            <p className="text-xs text-muted-foreground">{t.mass.retroText}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="mass-month"
                label={t.mass.retroMonth}
                hint={monthOk ? t.mass.retroMonthHint : undefined}
              >
                <MonthField
                  id="mass-month"
                  label={t.mass.retroMonth}
                  max={currentMonth}
                  value={month}
                  invalid={!monthOk}
                  onChange={(v) => {
                    setMonth(v);
                    reset();
                  }}
                />
                {!monthOk ? (
                  <p role="alert" className="text-xs text-destructive">
                    {t.mass.retroMonthInvalid}
                  </p>
                ) : null}
              </Field>
              <Field id="mass-amount" label={t.mass.amount}>
                <MoneyInput
                  id="mass-amount"
                  value={amount}
                  onChange={(v) => {
                    setAmount(v);
                    reset();
                  }}
                />
              </Field>
              {voucher ? (
                <Field id="mass-surcharge" label={t.mass.surcharge}>
                  <MoneyInput
                    id="mass-surcharge"
                    value={surcharge}
                    onChange={(v) => {
                      setSurcharge(v);
                      reset();
                    }}
                  />
                </Field>
              ) : null}
              {tariff.priceByCoachCategory ? (
                <FieldSelect
                  label={t.mass.coachCategory}
                  value={categoryId}
                  onChange={(v) => {
                    setCategoryId(v);
                    reset();
                  }}
                  options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
                />
              ) : null}
            </div>
            <ScopeFields
              scope={scope.scope}
              city={scope.city}
              branchIds={scope.branchIds}
              onChange={(patch) => {
                setScope((prev) => ({ ...prev, ...patch }));
                reset();
              }}
            />
            <Field id="mass-comment" label={t.mass.comment}>
              <Input
                id="mass-comment"
                value={comment}
                maxLength={500}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
          </div>
        ) : (
          <>
            <FieldSelect
              label={t.mass.version}
              value={versionId}
              onChange={(v) => {
                setVersionId(v);
                reset();
              }}
              options={tariff.priceVersions.map((v) => ({
                value: v.id,
                label: `${v.amount} ₸ с ${ruDay(v.effectiveFrom)} · ${v.scope}`,
              }))}
            />
            <Field id="mass-from" label={t.mass.from} hint={t.mass.fromHint}>
              <DateField
                clearable
                id="mass-from"
                value={from}
                onChange={(v) => {
                  setFrom(v);
                  reset();
                }}
              />
            </Field>
          </>
        )}
        <Button
          variant="outline"
          disabled={(retro ? !retroValid : !versionId) || calc.isPending}
          onClick={() => calc.mutate()}
        >
          {calc.isPending ? t.common.loading : t.mass.preview}
        </Button>
        {preview ? (
          <div className="min-w-0 space-y-3 rounded-md border p-3" data-testid="mass-preview">
            <p className="font-medium">{t.mass.affected(preview.services, preview.children)}</p>
            {preview.retroactive ? (
              <RetroPreview preview={preview} />
            ) : (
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
            )}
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
                required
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
        {retro ? (
          <ConfirmDialog
            trigger={applyButton}
            title={t.mass.confirmTitle}
            description={
              preview
                ? t.mass.confirmText(preview.services, preview.children, preview.totalDifference)
                : undefined
            }
            confirmLabel={t.mass.apply}
            destructive
            onConfirm={() => apply.mutateAsync().catch(() => undefined)}
          />
        ) : (
          <Button disabled={!canApply} onClick={() => apply.mutate()}>
            {t.mass.apply}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** Предпросмотр изменения цены задним числом: начисления, разница, пропущенные. */
function RetroPreview({ preview }: { preview: MassRecalcPreview }) {
  const t = useFinanceMessages();
  return (
    <div className="min-w-0 space-y-3">
      {preview.charges.length ? (
        <div className="max-h-72 overflow-auto rounded-md border">
          <table className="w-full min-w-[40rem] text-left text-xs">
            <caption className="sr-only">{t.mass.chargesTitle}</caption>
            <thead className="sticky top-0 bg-muted">
              <tr>
                <th scope="col" className="p-2">
                  {t.mass.colCharge}
                </th>
                <th scope="col" className="p-2">
                  {t.mass.colChild}
                </th>
                <th scope="col" className="p-2 text-right">
                  {t.mass.colOld}
                </th>
                <th scope="col" className="p-2 text-right">
                  {t.mass.colNew}
                </th>
                <th scope="col" className="p-2 text-right">
                  {t.mass.colDiff}
                </th>
                <th scope="col" className="p-2 text-right">
                  {t.mass.colPaid}
                </th>
                <th scope="col" className="p-2">
                  {t.mass.colNote}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {preview.charges.map((c) => (
                <tr key={c.chargeId}>
                  <td className="p-2">
                    {c.number}
                    <span className="block text-muted-foreground">{c.period}</span>
                  </td>
                  <td className="p-2">
                    {c.child.fullName}
                    <span className="block text-muted-foreground">{c.branch.name}</span>
                  </td>
                  <td className="p-2 text-right">
                    <Money value={c.oldAmount} />
                  </td>
                  <td className="p-2 text-right">
                    <Money value={c.newAmount} />
                  </td>
                  <td className="p-2 text-right">
                    <Money value={c.difference} strong />
                  </td>
                  <td className="p-2 text-right">
                    <Money value={c.paid} />
                  </td>
                  <td className="p-2 text-muted-foreground">{c.note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted-foreground">{t.mass.noCharges}</p>
      )}
      <p>
        {t.mass.totalDifference}: <Money value={preview.totalDifference} strong />
        <span className="block text-xs text-muted-foreground">{t.mass.totalHint}</span>
      </p>
      {preview.skippedCharges.length ? (
        <div
          className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"
          data-testid="mass-skipped-charges"
        >
          <p className="font-medium">{t.mass.skippedCharges(preview.skippedCharges.length)}</p>
          <p>{t.mass.skippedHint}</p>
          <ul className="mt-1 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-5">
            {preview.skippedCharges.map((s) => (
              <li key={s.chargeId}>
                {s.number}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
