import { MonthField as CommonMonthField } from '@/components/common/MonthField';
import { AlertTriangle } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { PlugZap } from 'lucide-react';
import { decimalError, type DecimalKind } from './payroll-validation';

/** Единая честная заглушка для вкладок без backend (данные не имитируются). */
export function PendingPanel() {
  const m = useMessages().pay.pending;
  return (
    <div data-testid="payroll-pending">
      <EmptyState icon={PlugZap} title={m.title} description={m.text} />
    </div>
  );
}

/**
 * Числовое поле: значение — строка, подсказка формата, ошибка показывается при непустом
 * некорректном вводе или после попытки отправки (`showRequired`).
 */
export function DecimalField({
  label,
  value,
  onChange,
  kind,
  required,
  showRequired,
  description,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  kind: DecimalKind;
  required?: boolean;
  showRequired?: boolean;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const v = useMessages().pay.validation;
  const error = decimalError(value, kind, v, required);
  const visible = value.trim() !== '' || showRequired ? error : null;
  return (
    <FormField
      label={label}
      error={visible ?? undefined}
      required={required}
      description={description}
      className={className}
    >
      <Input
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </FormField>
  );
}

export function MonthField({
  label,
  value,
  onChange,
  error,
  className,
  min,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  className?: string;
  min?: string;
}) {
  return (
    <FormField label={label} error={error ?? undefined} required className={className}>
      <CommonMonthField label={label} value={value} min={min} onChange={onChange} />
    </FormField>
  );
}

/** Ошибка отправки с сервера: 409 — как конфликт версий; 422 — со списком полей. */
export function ServerError({ error }: { error: unknown }) {
  const m = useMessages().pay.common;
  const id = useId();
  if (!error) return null;
  const e = toApiError(error);
  const conflict = e.status === 409;
  return (
    <div
      role="alert"
      aria-labelledby={id}
      data-testid={conflict ? 'server-conflict' : 'server-error'}
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <div className="min-w-0 space-y-1">
        <p id={id} className="font-medium text-destructive">
          {conflict ? m.conflictTitle : m.errorTitle}
        </p>
        <p className="break-words">{e.message}</p>
        {e.details?.length ? (
          <ul className="list-disc pl-4 text-muted-foreground">
            {e.details.flatMap((d) =>
              d.messages.map((msg) => (
                <li key={`${d.field}-${msg}`}>
                  {d.field}: {msg}
                </li>
              )),
            )}
          </ul>
        ) : null}
        {e.requestId ? (
          <p className="text-xs text-muted-foreground">
            ID: <code className="font-mono">{e.requestId}</code>
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ReadOnlyNotice() {
  const m = useMessages().pay.common;
  return (
    <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      {m.readOnly}
    </p>
  );
}
