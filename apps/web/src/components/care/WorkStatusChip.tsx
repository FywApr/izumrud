import type { WorkStatusRef } from '@izumrud/shared';
import { cn } from '@/lib/utils';

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Рабочий статус из справочника: цветная точка и название (цвет — не единственный носитель смысла). */
export function WorkStatusChip({
  status,
  className,
}: {
  status: Pick<WorkStatusRef, 'name' | 'color'>;
  className?: string;
}) {
  const color = HEX.test(status.color) ? status.color : '#64748b';
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full border bg-card px-2 py-0.5 text-xs font-medium',
        className,
      )}
      style={{ borderColor: `${color}66`, backgroundColor: `${color}1a` }}
    >
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: color }}
      />
      <span className="truncate">{status.name}</span>
    </span>
  );
}
