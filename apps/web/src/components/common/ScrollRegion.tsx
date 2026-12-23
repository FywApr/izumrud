import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

/**
 * Контейнер горизонтальной прокрутки таблицы: страница не уезжает, область фокусируется с клавиатуры,
 * на краях, где есть скрытое содержимое, показывается затемнение, а подсказка о прокрутке видна, пока есть куда листать.
 * Закрепление первого столбца — классом `sticky left-0` на ячейках таблицы.
 */
export function ScrollRegion({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const hint = useMessages().common.scrollHint;
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => ro?.disconnect();
  }, [measure]);
  return (
    <div className={cn('space-y-1', className)}>
      <div className="surface relative">
        <div
          ref={ref}
          role="region"
          aria-label={label}
          tabIndex={0}
          onScroll={measure}
          className="relative overflow-x-auto rounded-[inherit] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {children}
        </div>
        {edges.right ? (
          <div
            aria-hidden
            data-testid="scroll-fade-right"
            className="pointer-events-none absolute inset-y-0 right-0 z-20 w-8 rounded-r-[inherit] bg-gradient-to-l from-foreground/15 to-transparent"
          />
        ) : null}
        {edges.left ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 z-20 w-6 rounded-l-[inherit] bg-gradient-to-r from-foreground/10 to-transparent"
          />
        ) : null}
      </div>
      {edges.right ? (
        <p className="text-xs text-muted-foreground" data-testid="scroll-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
