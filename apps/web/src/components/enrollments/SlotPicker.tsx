import type { ScheduleSlotView } from '@izumrud/shared';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { slotLabel } from './schedule';

interface SlotPickerProps {
  slots: readonly ScheduleSlotView[];
  value: string[];
  onChange: (value: string[]) => void;
  /** Сколько дней нужно выбрать по тарифу; null — не ограничено. */
  required: number | null;
  /**
   * Длительность занятия по тарифу: занятия группы короче тарифа недоступны; более длинные
   * допустимы — время ребёнка выбирается отдельно (Замечания 30.11.2026, 1.4).
   */
  durationMinutes: number | null;
  label: string;
}

/**
 * Выбор дней только из расписания группы (ТЗ 2.1.7). Нельзя выбрать два занятия в один день и
 * больше дней, чем предусмотрено тарифом; окончательная проверка — на сервере.
 */
export function SlotPicker({
  slots,
  value,
  onChange,
  required,
  durationMinutes,
  label,
}: SlotPickerProps) {
  const selectedDays = new Set(slots.filter((s) => value.includes(s.id)).map((s) => s.dayOfWeek));
  const toggle = (slot: ScheduleSlotView) => {
    if (value.includes(slot.id)) onChange(value.filter((id) => id !== slot.id));
    else onChange([...value, slot.id]);
  };
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {slots.map((slot) => {
        const checked = value.includes(slot.id);
        const wrongDuration =
          durationMinutes !== null && slot.endMinute - slot.startMinute < durationMinutes;
        const dayTaken = !checked && selectedDays.has(slot.dayOfWeek);
        const limitReached = !checked && required !== null && value.length >= required;
        const disabled = wrongDuration || dayTaken || limitReached;
        return (
          <button
            key={slot.id}
            type="button"
            role="checkbox"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => toggle(slot)}
            className={cn(
              'inline-flex h-10 items-center gap-2 rounded-xl border px-3 text-sm font-medium tabular-nums transition-colors',
              checked
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card hover:border-primary/50 hover:bg-accent/40',
              disabled && 'cursor-not-allowed opacity-45 hover:border-border hover:bg-card',
            )}
            title={wrongDuration ? 'Занятие группы короче длительности тарифа' : undefined}
          >
            {checked ? <Check className="size-4" aria-hidden /> : null}
            {slotLabel(slot)}
          </button>
        );
      })}
    </div>
  );
}
