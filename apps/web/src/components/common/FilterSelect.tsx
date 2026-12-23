import type { ReactNode } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterSelectProps {
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
}

const BOX =
  'h-12 w-full min-w-0 rounded-xl border-border bg-card px-3 shadow-xs lg:w-40 lg:max-w-64 lg:grow';

/** Селект фильтра с подписью внутри поля («Филиал / Все филиалы»), как в макете ТЗ. */
export function FilterSelect({
  label,
  value,
  options,
  onChange,
  className,
  disabled,
}: FilterSelectProps) {
  return (
    <Select value={value} onValueChange={onChange} {...(disabled ? { disabled } : {})}>
      <SelectTrigger
        aria-label={label}
        title={options.find((o) => o.value === value)?.label}
        className={cn(BOX, 'data-[size=default]:h-12', className)}
      >
        {/* min-w-0 + flex-1 + block truncate: длинное значение («Демо-филиал Центральный»)
            обрезается многоточием внутри поля, а не вылезает на соседний фильтр. */}
        <span className="flex min-w-0 flex-1 flex-col text-left leading-tight">
          <span className="truncate text-[11px] text-muted-foreground">{label}</span>
          <span className="block w-full truncate text-sm font-medium">
            <SelectValue />
          </span>
        </span>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Произвольное содержимое в рамке фильтра (например, диапазон возраста). */
export function FilterBox({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(BOX, 'flex flex-col justify-center border', className)}
      role="group"
      aria-label={label}
    >
      <span className="text-[11px] leading-tight text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

/** Фильтр будущего модуля: та же форма, но явно неактивен и объясняет причину. */
export function UnavailableFilter({
  label,
  valueLabel,
  hint,
}: {
  label: string;
  valueLabel: string;
  hint: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          tabIndex={0}
          aria-disabled
          aria-label={`${label}: ${hint}`}
          className={cn(
            BOX,
            'flex cursor-not-allowed flex-col justify-center border border-dashed bg-muted/40 opacity-70',
          )}
        >
          <span className="text-[11px] leading-tight text-muted-foreground">{label}</span>
          <span className="text-sm text-muted-foreground">{valueLabel}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
