import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export type KpiTone = 'emerald' | 'amber' | 'teal' | 'rose' | 'sky';

const TONES: Record<KpiTone, { icon: string; card: string; watermark: string }> = {
  emerald: { icon: 'bg-emerald-600 text-white', card: 'bg-card', watermark: 'text-emerald-600/12' },
  amber: {
    icon: 'bg-amber-500 text-white',
    card: 'bg-gradient-to-br from-amber-50/80 to-card',
    watermark: 'text-amber-500/15',
  },
  teal: { icon: 'bg-teal-600 text-white', card: 'bg-card', watermark: 'text-teal-600/12' },
  rose: {
    icon: 'bg-rose-500 text-white',
    card: 'bg-gradient-to-br from-rose-50 to-card',
    watermark: 'text-rose-500/15',
  },
  sky: { icon: 'bg-sky-600 text-white', card: 'bg-card', watermark: 'text-sky-600/12' },
};

interface KpiCardProps {
  title: string;
  /** Значение. null/undefined + `unavailable` — показывается подпись отсутствия данных (не ноль). */
  value: ReactNode;
  icon: LucideIcon;
  tone?: KpiTone;
  hint?: ReactNode;
  loading?: boolean;
  className?: string;
}

/**
 * Компактная KPI-карточка (верхний ряд макета ТЗ «Список детей»). Показывает только переданное
 * значение — сравнения «к прошлому месяцу» выводятся, лишь когда есть реальные данные.
 */
export function KpiCard({
  title,
  value,
  icon: Icon,
  tone = 'emerald',
  hint,
  loading,
  className,
}: KpiCardProps) {
  const t = TONES[tone];
  return (
    <section
      className={cn(
        'surface @container relative min-w-0 overflow-hidden p-3.5 sm:p-5',
        t.card,
        className,
      )}
      aria-label={title}
    >
      <Icon
        className={cn('pointer-events-none absolute -right-2 -bottom-3 size-20', t.watermark)}
        aria-hidden
      />
      <div className="relative flex min-w-0 flex-col items-start gap-2.5 @[22rem]:flex-row @[22rem]:gap-3.5">
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl shadow-sm sm:size-12',
            t.icon,
          )}
        >
          <Icon className="size-5.5" aria-hidden />
        </span>
        <div className="min-w-0 max-w-full flex-1">
          <p className="text-sm font-medium text-foreground/80">{title}</p>
          {loading ? (
            <Skeleton className="mt-1.5 h-8 w-16" />
          ) : (
            <p className="mt-0.5 text-[clamp(1rem,11cqw,1.75rem)] font-bold tracking-tight whitespace-nowrap tabular-nums">
              {value}
            </p>
          )}
          {hint ? (
            <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{hint}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
