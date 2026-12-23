import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { DateField } from './DateField';

interface DateTimeFieldProps {
  id?: string;
  /** Значение `ГГГГ-ММ-ДДTЧЧ:ММ` (как у type="datetime-local") либо пустая строка. */
  value: string;
  onChange: (value: string) => void;
  /** Доступное имя поля времени (например, «Начало: время»). */
  timeLabel: string;
  disabled?: boolean;
  className?: string;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean | undefined;
  'aria-required'?: boolean | undefined;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Дата и время: DateField (ДД.ММ.ГГГГ) + поле времени 24 ч; значение — `ГГГГ-ММ-ДДTЧЧ:ММ`. */
export function DateTimeField({
  id,
  value,
  onChange,
  timeLabel,
  disabled,
  className,
  'aria-describedby': describedBy,
  'aria-invalid': ariaInvalid,
  'aria-required': ariaRequired,
}: DateTimeFieldProps) {
  const [date, setDate] = useState(value.slice(0, 10));
  const [time, setTime] = useState(value.slice(11, 16));
  const [lastEmitted, setLastEmitted] = useState(value);
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== lastEmitted) {
      setLastEmitted(value);
      setDate(value.slice(0, 10));
      setTime(value.slice(11, 16));
    }
  }
  const emit = (d: string, t: string) => {
    const next = d && TIME_RE.test(t) ? `${d}T${t}` : '';
    setLastEmitted(next);
    if (next !== value) onChange(next);
  };
  return (
    <div className={cn('flex gap-2', className)}>
      <DateField
        {...(id ? { id } : {})}
        className="w-auto min-w-0 flex-1"
        value={date}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={ariaInvalid}
        aria-required={ariaRequired}
        onChange={(d) => {
          setDate(d);
          emit(d, time);
        }}
      />
      <Input
        type="time"
        step={60}
        className="w-28 shrink-0"
        aria-label={timeLabel}
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        value={time}
        onChange={(e) => {
          setTime(e.target.value);
          emit(date, e.target.value);
        }}
      />
    </div>
  );
}
