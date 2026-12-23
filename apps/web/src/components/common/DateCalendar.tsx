import { useMemo } from 'react';
import { Calendar } from '@/components/ui/calendar';
import { todayInAlmaty } from '@/shared/lib/files';

function isoToLocal(iso: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

function localToIso(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface Props {
  value: string;
  min?: string | undefined;
  max?: string | undefined;
  onSelect: (iso: string) => void;
}

/** Календарь выбора даты (подгружается лениво при первом открытии). */
export default function DateCalendar({ value, min, max, onSelect }: Props) {
  const selected = isoToLocal(value);
  const minDate = min ? isoToLocal(min) : undefined;
  const maxDate = max ? isoToLocal(max) : undefined;
  const today = useMemo(() => isoToLocal(todayInAlmaty()) ?? new Date(), []);
  let initial = selected ?? today;
  if (!selected && maxDate && initial > maxDate) initial = maxDate;
  if (!selected && minDate && initial < minDate) initial = minDate;
  const currentYear = today.getFullYear();
  return (
    <Calendar
      mode="single"
      required
      captionLayout="dropdown"
      defaultMonth={initial}
      startMonth={minDate ?? new Date(1920, 0)}
      endMonth={maxDate ?? new Date(currentYear + 10, 11)}
      selected={selected}
      today={today}
      disabled={[
        ...(minDate ? [{ before: minDate }] : []),
        ...(maxDate ? [{ after: maxDate }] : []),
      ]}
      onSelect={(d) => {
        if (d) onSelect(localToIso(d));
      }}
    />
  );
}
