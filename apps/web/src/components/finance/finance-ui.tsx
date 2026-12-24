import { CHARGE_STATUS_LABELS, type ChargeStatus } from '@izumrud/shared';
import type { ReactNode } from 'react';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { formatMoney } from '@/shared/lib/format';

/** Сумма с сервера (строка NUMERIC) — без пересчёта на клиенте. */
export function Money({
  value,
  className,
  strong,
}: {
  value: string | null | undefined;
  className?: string;
  strong?: boolean;
}) {
  const negative = typeof value === 'string' && value.startsWith('-');
  return (
    <span
      className={cn(
        'whitespace-nowrap tabular-nums',
        strong && 'font-semibold',
        negative && 'text-rose-600',
        className,
      )}
    >
      {formatMoney(value)}
    </span>
  );
}

const CHARGE_TONE: Record<ChargeStatus, StatusTone> = {
  UNPAID: 'danger',
  PARTIAL: 'warning',
  PAID: 'success',
  RECALCULATED: 'info',
};
export function ChargeStatusBadge({ status }: { status: ChargeStatus }) {
  return <StatusBadge label={CHARGE_STATUS_LABELS[status]} tone={CHARGE_TONE[status]} />;
}

/** Поле ввода: подпись + значение (в формах финансов). */
export function Field({
  id,
  label,
  children,
  hint,
  required,
}: {
  id?: string;
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  /** Обязательное поле: к подписи добавляется «*». */
  required?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label
        htmlFor={id}
        className={required ? "after:text-destructive after:content-['*']" : undefined}
      >
        {label}
      </Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function MoneyInput({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <Input
      id={id}
      inputMode="decimal"
      autoComplete="off"
      placeholder="0.00"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, '').replace(',', '.'))}
    />
  );
}
