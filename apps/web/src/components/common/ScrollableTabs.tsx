import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Полоса вкладок с горизонтальной прокруткой и видимыми стрелками: когда вкладки не помещаются,
 * по краям появляются кнопки прокрутки, активная вкладка прокручивается в видимую область.
 * Клавиатура: стрелки внутри самих вкладок (Radix), кнопки стрелок — только для мыши/касания.
 */
export function ScrollableTabs({
  children,
  activeKey,
  leftLabel = 'Прокрутить вкладки влево',
  rightLabel = 'Прокрутить вкладки вправо',
  className,
}: {
  children: ReactNode;
  /** Меняется при смене активной вкладки: полоса прокручивает её в видимую область. */
  activeKey?: string;
  leftLabel?: string;
  rightLabel?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
    });
  }, []);
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [update]);
  useEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeKey]);
  const scrollBy = (dir: -1 | 1) => {
    const el = ref.current;
    el?.scrollBy?.({ left: dir * Math.max(160, el.clientWidth * 0.6), behavior: 'smooth' });
  };
  const arrow =
    'absolute top-0 z-10 flex h-10 w-8 items-center justify-center bg-background/95 text-foreground shadow-sm hover:bg-muted';
  return (
    <div className={cn('relative', className)}>
      {edges.left ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={leftLabel}
          onClick={() => scrollBy(-1)}
          className={cn(arrow, 'left-0 rounded-r-md border-r')}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </button>
      ) : null}
      <div ref={ref} onScroll={update} className="overflow-x-auto [scrollbar-width:thin]">
        {children}
      </div>
      {edges.right ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={rightLabel}
          onClick={() => scrollBy(1)}
          className={cn(arrow, 'right-0 rounded-l-md border-l')}
        >
          <ChevronRight className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
