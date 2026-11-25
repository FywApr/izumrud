import type { ChildMedicalSummary } from '@izumrud/shared';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

const DOT: Record<ChildMedicalSummary['status'], string> = {
  CLEARED: 'bg-emerald-500',
  EXPIRING: 'bg-amber-500',
  NONE: 'bg-slate-300',
  SUSPENDED: 'bg-rose-500',
};

/**
 * Медицинский допуск (ТЗ 2.1.28): точка + «Допущен до …» / «Истекает …» / «Нет допуска» /
 * «Отстранён». Только предупреждение — ничего не блокирует.
 */
export function MedicalIndicator({
  medical,
  className,
}: {
  medical: ChildMedicalSummary;
  className?: string;
}) {
  const m = useMessages().cp.medical;
  const date = medical.validUntil ? formatDate(medical.validUntil, { timeZone: 'UTC' }) : null;
  const primary = m.short[medical.status];
  const suspendedUntil = medical.suspendedUntil
    ? formatDate(medical.suspendedUntil, { timeZone: 'UTC' })
    : null;
  const secondary =
    medical.status === 'SUSPENDED'
      ? suspendedUntil
        ? `${m.until} ${suspendedUntil}`
        : null
      : medical.status === 'NONE'
        ? null
        : date
          ? `${m.until} ${date}`
          : m.indefinite;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', DOT[medical.status])} />
      <span
        className={cn(
          'text-xs leading-tight',
          medical.status === 'SUSPENDED'
            ? 'text-rose-600'
            : medical.status === 'EXPIRING'
              ? 'text-amber-700'
              : 'text-foreground/80',
        )}
      >
        {primary}
        {secondary ? <span className="block whitespace-nowrap">{secondary}</span> : null}
      </span>
    </span>
  );
}
