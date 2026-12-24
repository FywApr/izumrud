import { CHILD_STATUS_LABELS, type ChildStatus } from '@izumrud/shared';
import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CHILD_STATUS_SHORT } from './child-status';

const STYLES: Record<ChildStatus, string> = {
  TRIAL: 'bg-amber-100 text-amber-800',
  ONBOARDING: 'bg-indigo-100 text-indigo-800',
  COLD: 'bg-sky-100 text-sky-800',
  ACTIVE: 'bg-emerald-100 text-emerald-800',
  EXPELLED: 'bg-rose-100 text-rose-700',
  ARCHIVED: 'bg-slate-200/80 text-slate-700',
};

interface ChildStatusBadgeProps {
  status: ChildStatus;
  className?: string;
  /** Крупный вариант с иконкой — для summary карточки. */
  size?: 'sm' | 'lg';
}

/** Статус ребёнка: цветная «пилюля» (цвет — не единственный носитель смысла: всегда есть текст). */
export function ChildStatusBadge({ status, className, size = 'sm' }: ChildStatusBadgeProps) {
  return (
    <span
      title={CHILD_STATUS_LABELS[status]}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg font-medium whitespace-nowrap',
        size === 'lg' ? 'px-3 py-1.5 text-sm' : 'px-2.5 py-1 text-xs',
        STYLES[status],
        className,
      )}
    >
      {size === 'lg' && status === 'ACTIVE' ? (
        <CheckCircle2 className="size-4" aria-hidden />
      ) : null}
      {size === 'lg' ? CHILD_STATUS_LABELS[status] : CHILD_STATUS_SHORT[status]}
    </span>
  );
}
