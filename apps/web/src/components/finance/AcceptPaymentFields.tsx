import type { SalePaymentResult } from '@izumrud/shared';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useEffect, useId } from 'react';
import { Link } from 'react-router';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { Field, MoneyInput } from './finance-ui';
import {
  effectiveAmount,
  methodLabel,
  readLastMethod,
  rememberLastMethod,
  useActiveMethods,
  type AcceptPaymentErrors,
  type AcceptPaymentValue,
} from './accept-payment';

/**
 * Блок «Принять оплату сейчас» в конце формы оформления абонемента (А1) и записи на пробное (П2).
 * Сумма подставляется, но редактируется; «Номер чека / перевода» обязателен, если способ его
 * требует (Ф8). Блок необязателен: без него услуга сохраняется «Без оплаты».
 */
export function AcceptPaymentFields({
  value,
  onChange,
  suggestedAmount,
  organizationId,
  errors,
  showErrors,
  disabled,
  title,
  hint,
}: {
  value: AcceptPaymentValue;
  onChange: (patch: Partial<AcceptPaymentValue>) => void;
  /** Подсказка суммы (строка NUMERIC) — например, часть родителя из расчёта. */
  suggestedAmount: string;
  organizationId: string | undefined;
  /** Ошибки по полям: клиентская проверка и ответ сервера. */
  errors: AcceptPaymentErrors;
  /** Показывать ошибки клиентской проверки (после попытки отправки/ухода с поля). */
  showErrors: boolean;
  disabled?: boolean;
  title?: string;
  hint?: string;
}) {
  const t = useMessages().sp.accept;
  const uid = useId();
  const { methods, isLoading, isError, error, refetch } = useActiveMethods(
    organizationId,
    value.enabled,
  );
  const method = methods.find((m) => m.id === value.methodId);
  // Меньше кликов: единственный способ или способ, выбранный в прошлый раз, подставляется сам.
  const firstId = methods.length === 1 ? methods[0]!.id : null;
  useEffect(() => {
    if (!value.enabled || value.methodId || methods.length === 0) return;
    const remembered = readLastMethod(organizationId);
    const pick = firstId ?? (methods.some((m) => m.id === remembered) ? remembered : null);
    if (pick) onChange({ methodId: pick });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.enabled, value.methodId, methods.length, firstId, organizationId]);
  const needsReference = Boolean(method?.requiresReference);
  const amount = effectiveAmount(value, suggestedAmount);
  const show = (k: keyof AcceptPaymentErrors) => (showErrors ? errors[k] : undefined);
  const amountError = show('amount');
  const methodError = show('methodId');
  const refError = show('externalReference');
  return (
    <section
      className="space-y-3 rounded-xl border border-border bg-card p-4"
      aria-label={title ?? t.title}
      data-testid="accept-payment"
    >
      <label className="flex items-start gap-2.5 text-sm font-medium">
        <Checkbox
          checked={value.enabled}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ enabled: v === true })}
          data-testid="accept-payment-toggle"
        />
        <span className="min-w-0">{t.toggle}</span>
      </label>
      {!value.enabled ? (
        <p className="text-xs text-muted-foreground">{hint ?? t.toggleHint}</p>
      ) : null}
      {value.enabled ? (
        <div className="space-y-3">
          <Field
            id={`${uid}-amount`}
            label={t.amount}
            hint={amountError ? undefined : t.amountHint}
          >
            <MoneyInput
              id={`${uid}-amount`}
              value={amount}
              disabled={disabled}
              onChange={(v) => onChange({ amount: v })}
            />
            {amountError ? (
              <p
                role="alert"
                className="text-xs text-destructive"
                data-testid="accept-amount-error"
              >
                {amountError}
              </p>
            ) : null}
          </Field>
          {isLoading ? (
            <Skeleton className="h-9 w-full" aria-label={t.methodsLoading} />
          ) : isError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
            >
              <span>
                {t.methodsError}: {toApiError(error).message}
              </span>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                {t.retry}
              </Button>
            </div>
          ) : methods.length === 0 && organizationId ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t.methodsEmpty}
            </p>
          ) : !organizationId ? null : (
            <div className="space-y-1.5">
              <FieldSelect
                label={t.method}
                placeholder={t.methodPlaceholder}
                value={value.methodId}
                disabled={disabled}
                onChange={(v) => {
                  rememberLastMethod(organizationId, v);
                  onChange({ methodId: v });
                }}
                options={methods.map((m) => ({ value: m.id, label: methodLabel(m) }))}
              />
              {methodError ? (
                <p role="alert" className="text-xs text-destructive">
                  {methodError}
                </p>
              ) : null}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-ref`}>
              {needsReference ? t.referenceRequired : t.reference}
              {needsReference ? (
                <span className="text-destructive" aria-hidden>
                  {' '}
                  *
                </span>
              ) : null}
            </Label>
            <Input
              id={`${uid}-ref`}
              value={value.externalReference}
              maxLength={100}
              autoComplete="off"
              disabled={disabled}
              required={needsReference}
              aria-required={needsReference}
              aria-invalid={Boolean(refError)}
              aria-describedby={
                refError ? `${uid}-ref-error` : needsReference ? `${uid}-ref-hint` : undefined
              }
              onChange={(e) => onChange({ externalReference: e.target.value })}
            />
            {needsReference && !refError ? (
              <p id={`${uid}-ref-hint`} className="text-xs text-muted-foreground">
                {t.referenceHint}
              </p>
            ) : null}
            {refError ? (
              <p id={`${uid}-ref-error`} role="alert" className="text-xs text-destructive">
                {refError}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Итог операции с оплатой: «Оплачено» показывается только при status = PAID. NOT_PAID/FAILED —
 * явное «сохранено без оплаты» с сообщением сервера и ссылкой на «Ожидают оплаты».
 */
export function SalePaymentNotice({
  result,
  subject,
  duplicate,
  canOpenAwaiting,
}: {
  result: SalePaymentResult;
  subject: 'enrollment' | 'trial';
  duplicate?: boolean;
  canOpenAwaiting: boolean;
}) {
  const t = useMessages().sp.result;
  const paid = result.status === 'PAID';
  const title = paid
    ? t.paid(result.paymentNumber)
    : result.status === 'FAILED'
      ? `${subject === 'trial' ? t.trialNotPaid : t.enrollmentNotPaid}. ${t.failedTitle}`
      : subject === 'trial'
        ? t.trialNotPaid
        : t.enrollmentNotPaid;
  const tone = paid
    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
    : result.status === 'FAILED'
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : 'border-sky-300 bg-sky-50 text-sky-900';
  const Icon = paid ? CheckCircle2 : result.status === 'FAILED' ? AlertTriangle : Info;
  return (
    <div className="space-y-2" data-testid="sale-payment-result">
      <div
        role={paid ? 'status' : 'alert'}
        className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm ${tone}`}
        data-status={result.status}
      >
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="font-medium break-words">{title}</p>
          {result.message ? <p className="break-words">{result.message}</p> : null}
          {paid && result.allocated !== null && result.toBalance !== null ? (
            <p className="text-xs">
              {t.allocated(formatMoney(result.allocated), formatMoney(result.toBalance))}
            </p>
          ) : null}
          {!paid ? <p className="text-xs">{t.notPaidHint}</p> : null}
          {!paid && canOpenAwaiting ? (
            <Link
              to="/finance?tab=awaiting"
              className="inline-block text-sm font-medium underline underline-offset-2"
            >
              {t.awaitingLink}
            </Link>
          ) : null}
          {duplicate ? <p className="text-xs">{t.duplicateRequest}</p> : null}
        </div>
      </div>
      <PaymentWarnings warnings={result.warnings} />
    </div>
  );
}

/** Некритичные предупреждения оплаты (DUPLICATE_REFERENCE): не блокируют, но заметны. */
export function PaymentWarnings({
  warnings,
}: {
  warnings: { code: string; message: string }[] | undefined;
}) {
  const t = useMessages().sp.result;
  if (!warnings?.length) return null;
  return (
    <ul className="space-y-1" data-testid="payment-warnings">
      {warnings.map((w, i) => (
        <li
          key={`${w.code}-${i}`}
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="break-words">
            <span className="font-medium">{t.warningTitle}: </span>
            {w.message || (w.code === 'DUPLICATE_REFERENCE' ? t.duplicateReference : w.code)}
          </span>
        </li>
      ))}
    </ul>
  );
}
