import { FileInput } from '@/components/common/FileInput';
import { DateField } from '@/components/common/DateField';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChildPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { financeApi, newRequestKey } from '@/shared/api/finance-api';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatMoney } from '@/shared/lib/format';
import { PaymentWarnings } from './AcceptPaymentFields';
import { mapPaymentFieldErrors, readLastMethod, rememberLastMethod } from './accept-payment';
import { Field, Money, MoneyInput } from './finance-ui';
import { humanizeDescription, isMoney, useFinanceMessages } from './finance-utils';

/**
 * «Добавить ручную оплату» (ТЗ 2.2.8–2.2.10). Автор не выбирается — им становится вошедший
 * сотрудник. Распределение показывает сервер тем же алгоритмом, что и при сохранении.
 */
export function AddPaymentDialog({
  open,
  onOpenChange,
  child,
  presetAmount,
  presetTaskId,
  presetChargeIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  child?: { id: string; fullName: string } | null;
  /** Сумма из запроса отдела учёта. */
  presetAmount?: string;
  /** Запрос «Проверить оплату» из отдела учёта. */
  presetTaskId?: string;
  /** Из «Ожидают оплаты»: оплата сразу привязывается к начислениям строки. */
  presetChargeIds?: string[];
}) {
  const t = useFinanceMessages();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.payments.dialogTitle}</DialogTitle>
          <DialogDescription>{t.payments.dialogText}</DialogDescription>
        </DialogHeader>
        {open ? (
          <PaymentForm
            presetChild={child ?? null}
            presetAmount={presetAmount}
            presetTaskId={presetTaskId}
            presetChargeIds={presetChargeIds}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({
  presetChild,
  presetAmount,
  presetTaskId,
  presetChargeIds,
  onDone,
}: {
  presetChild: { id: string; fullName: string } | null;
  presetAmount?: string;
  presetTaskId?: string;
  presetChargeIds?: string[];
  onDone: () => void;
}) {
  const t = useFinanceMessages();
  const sp = useMessages().sp;
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [requestKey] = useState(newRequestKey);
  const [picked, setPicked] = useState<PickedEntity | null>(
    presetChild ? { id: presetChild.id, label: presetChild.fullName } : null,
  );
  const [amount, setAmount] = useState(presetAmount ?? '');
  const [pickedMethodId, setMethodId] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [purpose, setPurpose] = useState('');
  const [comment, setComment] = useState('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [explicit, setExplicit] = useState<string[]>(presetChargeIds ?? []);
  const [reference, setReference] = useState('');
  const [refTouched, setRefTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<{ externalReference?: string }>({});
  const [warnings, setWarnings] = useState<{ code: string; message: string }[] | null>(null);
  const childId = picked?.id ?? null;

  const account = useQuery({
    queryKey: ['finance', 'account', childId],
    queryFn: () => financeApi.account(childId!),
    enabled: Boolean(childId),
  });
  // Способы оплаты — только организации ребёнка: сервер отклоняет способ чужой организации.
  const orgId = account.data?.organizationId;
  const methods = useQuery({
    queryKey: ['finance', 'methods', orgId],
    queryFn: () => financeApi.methods(orgId),
    enabled: Boolean(orgId),
  });
  const preview = useQuery({
    queryKey: ['finance', 'preview', childId, amount, explicit.join(',')],
    queryFn: () => financeApi.preview({ childId: childId!, amount, chargeIds: explicit }),
    enabled: Boolean(childId) && isMoney(amount),
  });
  const save = useMutation({
    mutationFn: () =>
      financeApi.createPayment(
        {
          childId: childId!,
          amount,
          methodId,
          paidOn,
          purpose: purpose.trim() || undefined,
          comment: comment.trim() || undefined,
          chargeIds: explicit.length ? explicit : undefined,
          taskId: presetTaskId,
          externalReference: reference.trim() || undefined,
          requestKey,
        },
        receipt,
      ),
    onSuccess: (p) => {
      rememberLastMethod(orgId, methodId);
      toast.success(p.duplicate ? t.payments.duplicate : t.payments.saved);
      void qc.invalidateQueries({ queryKey: ['finance'] });
      void qc.invalidateQueries({ queryKey: ['children'] });
      void qc.invalidateQueries({ queryKey: ['child-services'] });
      // Ф8: дубль номера не блокирует оплату, но предупреждение должно быть замечено.
      if (p.warnings?.length) setWarnings(p.warnings);
      else onDone();
    },
    onError: (e) => {
      setServerErrors(mapPaymentFieldErrors(e));
      toast.error(toApiError(e).message);
    },
  });
  const activeMethods = (methods.data ?? []).filter((m) => m.status === 'ACTIVE');
  // Как в форме продажи: если способ не выбран, подставляется последний использованный.
  const lastMethodId = readLastMethod(orgId);
  const methodId =
    pickedMethodId ||
    (activeMethods.some((m) => m.id === lastMethodId) ? (lastMethodId ?? '') : '');
  const open = account.data?.openCharges ?? [];
  const methodOk = activeMethods.some((m) => m.id === methodId);
  const method = activeMethods.find((m) => m.id === methodId);
  const needsReference = Boolean(method?.requiresReference);
  const referenceMissing = needsReference && reference.trim() === '';
  const refError =
    serverErrors.externalReference ??
    (referenceMissing && refTouched ? sp.accept.errors.reference : undefined);
  const valid =
    Boolean(childId) &&
    isMoney(amount) &&
    methodOk &&
    !referenceMissing &&
    paidOn !== '' &&
    paidOn <= today;
  const missing = [
    !childId ? t.payments.missing.child : null,
    !isMoney(amount) ? t.payments.missing.amount : null,
    paidOn === '' || paidOn > today ? t.payments.missing.date : null,
    !methodOk ? t.payments.missing.method : null,
    methodOk && referenceMissing ? t.payments.missing.reference : null,
  ].filter((x): x is string => x !== null);

  if (warnings) {
    return (
      <>
        <div className="space-y-3" data-testid="payment-saved-warning">
          <p role="status" className="text-sm font-medium">
            {t.payments.saved}
          </p>
          <PaymentWarnings warnings={warnings} />
        </div>
        <DialogFooter>
          <Button onClick={onDone}>{sp.result.close}</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <div className="min-w-0 space-y-3">
        {presetChild ? (
          <p className="text-sm">
            {t.common.child}: <span className="font-medium">{presetChild.fullName}</span>
          </p>
        ) : (
          <Field required label={t.payments.childPick} hint={t.payments.childSearch}>
            <ChildPicker
              value={picked}
              onChange={(v) => {
                setPicked(v);
                setExplicit([]);
              }}
            />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field required id="pay-amount" label={`${t.common.amount}, ₸`}>
            <MoneyInput id="pay-amount" value={amount} onChange={setAmount} />
          </Field>
          <Field required id="pay-date" label={t.payments.paidOnLabel}>
            <DateField clearable id="pay-date" max={today} value={paidOn} onChange={setPaidOn} />
          </Field>
        </div>
        <FieldSelect
          required
          label={t.common.method}
          value={methodId}
          onChange={(v) => {
            setMethodId(v);
            setServerErrors({});
          }}
          placeholder={t.common.method}
          options={activeMethods.map((m) => ({
            value: m.id,
            label: m.channel ? `${m.name} · ${m.channel}` : m.name,
          }))}
        />
        <div className="space-y-1.5">
          <Label htmlFor="pay-reference">
            {needsReference ? sp.accept.referenceRequired : sp.payment.optional}
            {needsReference ? (
              <span className="text-destructive" aria-hidden>
                {' '}
                *
              </span>
            ) : null}
          </Label>
          <Input
            id="pay-reference"
            value={reference}
            maxLength={100}
            autoComplete="off"
            required={needsReference}
            aria-required={needsReference}
            aria-invalid={Boolean(refError)}
            aria-describedby={refError ? 'pay-reference-error' : undefined}
            onChange={(e) => {
              setReference(e.target.value);
              setServerErrors({});
            }}
            onBlur={() => setRefTouched(true)}
          />
          {refError ? (
            <p id="pay-reference-error" role="alert" className="text-xs text-destructive">
              {refError}
            </p>
          ) : null}
        </div>
        <Field id="pay-purpose" label={t.common.purpose}>
          <Input
            id="pay-purpose"
            value={purpose}
            maxLength={500}
            onChange={(e) => setPurpose(e.target.value)}
          />
        </Field>
        {open.length ? (
          <fieldset className="min-w-0 space-y-1.5">
            <legend className="text-sm font-medium">{t.payments.explicit}</legend>
            {open.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={explicit.includes(c.id)}
                  onCheckedChange={(v) =>
                    setExplicit((prev) => (v ? [...prev, c.id] : prev.filter((x) => x !== c.id)))
                  }
                />
                <span className="min-w-0 flex-1 truncate">
                  {c.number} · {humanizeDescription(c.title)} · {humanizeDescription(c.period)}
                </span>
                <Money value={c.remaining} />
              </label>
            ))}
          </fieldset>
        ) : childId && account.data ? (
          <p className="text-xs text-muted-foreground">{t.payments.noOpenCharges}</p>
        ) : null}
        <Field id="pay-comment" label={t.common.comment}>
          <Textarea
            id="pay-comment"
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <Field id="pay-receipt" label={t.payments.receiptLabel}>
          <FileInput
            id="pay-receipt"
            value={receipt}
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
          />
        </Field>
        {preview.data ? (
          <section
            className="rounded-lg border bg-muted/30 p-3 text-sm"
            data-testid="payment-preview"
          >
            <h3 className="mb-1.5 font-medium">{t.payments.previewTitle}</h3>
            <ul className="space-y-1">
              {preview.data.lines.map((l) => (
                <li key={l.chargeId} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">
                    {l.chargeNumber} · {l.title}
                  </span>
                  <Money value={l.amount} />
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              {t.payments.previewDebt(
                formatMoney(preview.data.debtBefore),
                formatMoney(preview.data.debtAfter),
              )}{' '}
              · {t.payments.previewBalance(formatMoney(preview.data.toBalance))}
            </p>
          </section>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {t.common.cancel}
        </Button>
        {!valid && missing.length ? (
          <p
            className="text-xs text-muted-foreground sm:mr-auto sm:self-center"
            role="status"
            data-testid="payment-missing"
          >
            {t.payments.missingHint(missing)}
          </p>
        ) : null}
        <Button
          disabled={!valid || save.isPending}
          onClick={() => save.mutate()}
          data-testid="payment-submit"
        >
          {t.common.save}
        </Button>
      </DialogFooter>
    </>
  );
}
