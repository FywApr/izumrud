import { FilterX } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

interface FilterBarProps {
  children: ReactNode;
  /** Показывается, если хотя бы один фильтр активен. */
  onReset?: () => void;
  hasActiveFilters?: boolean;
  className?: string;
}

/** Панель фильтров: на мобильных элементы идут колонкой, на десктопе — в строку. */
export function FilterBar({ children, onReset, hasActiveFilters, className }: FilterBarProps) {
  const m = useMessages();
  return (
    <div
      role="search"
      aria-label={m.common.filters}
      className={cn('flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center', className)}
    >
      {children}
      {onReset && hasActiveFilters ? (
        <Button variant="ghost" size="sm" onClick={onReset} className="self-start sm:self-auto">
          <FilterX aria-hidden />
          {m.common.reset}
        </Button>
      ) : null}
    </div>
  );
}
