import type { ChildMedicalSummary } from '@izumrud/shared';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

const DOT: Record<ChildMedicalSummary['status'], string> = {
  VALID: 'bg-emerald-500',
  EXPIRED: 'bg-rose-500',
  MISSING: 'bg-slate-300',
};

/** Медстатус в стиле макета ТЗ: цветная точка + «Действительна до …» / «Просрочена с …» / «Нет справки». */
export function MedicalIndicator({
  medical,
  className,
}: {
  medical: ChildMedicalSummary;
  className?: string;
}) {
  const m = useMessages().cp.medical;
  const date = medical.validUntil ? formatDate(medical.validUntil, { timeZone: 'UTC' }) : null;
  const primary =
    medical.status === 'VALID'
      ? m.validShort
      : medical.status === 'EXPIRED'
        ? m.expiredShort
        : m.MISSING;
  const secondary =
    medical.status === 'VALID'
      ? date
        ? `${m.until} ${date}`
        : m.indefinite
      : medical.status === 'EXPIRED' && date
        ? `${m.since} ${date}`
        : null;
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', DOT[medical.status])} />
      <span
        className={cn(
          'text-xs leading-tight',
          medical.status === 'EXPIRED' ? 'text-rose-600' : 'text-foreground/80',
        )}
      >
        {primary}
        {secondary ? <span className="block whitespace-nowrap">{secondary}</span> : null}
      </span>
    </span>
  );
}
