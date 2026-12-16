import { useId } from 'react';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface SectionItem {
  value: string;
  label: string;
}

/**
 * Выбор раздела выпадающим списком (узкие экраны): все разделы доступны без горизонтальной прокрутки,
 * текущий раздел всегда виден в поле.
 */
export function SectionSelect({
  items,
  value,
  onValueChange,
  label,
  className,
}: {
  items: readonly SectionItem[];
  value: string;
  onValueChange: (value: string) => void;
  /** Доступное имя поля (например, «Разделы карточки»). */
  label: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('space-y-1', className)}>
      <span id={id} className="sr-only">
        {label}
      </span>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger aria-labelledby={id} className="h-11 w-full text-[15px] font-medium">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Вкладки, которые помещаются на любой ширине: до md — выпадающий список разделов, от md — вкладки
 * переносятся на несколько строк (без скрытой горизонтальной прокрутки). Используется внутри `<Tabs>`.
 */
export function ResponsiveTabsList({
  items,
  value,
  onValueChange,
  label,
  className,
  listClassName,
  triggerClassName,
}: {
  items: readonly SectionItem[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  className?: string;
  listClassName?: string;
  triggerClassName?: string;
}) {
  return (
    <div className={className}>
      <SectionSelect
        className="md:hidden"
        items={items}
        value={value}
        onValueChange={onValueChange}
        label={label}
      />
      <TabsList
        variant="line"
        aria-label={label}
        className={cn(
          'hidden h-auto w-full flex-wrap justify-start gap-x-0 gap-y-1 group-data-horizontal/tabs:h-auto md:flex',
          listClassName,
        )}
      >
        {items.map((item) => (
          <TabsTrigger
            key={item.value}
            value={item.value}
            className={cn('flex-none', triggerClassName)}
          >
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  );
}
