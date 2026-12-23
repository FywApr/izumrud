import { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { RU_MONTHS } from './month-utils';

// Как у Input/Select проекта: h-8 по умолчанию, h-12 («lg») в панелях фильтров с крупными элементами.
const CHEV =
  'pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground';
const NATIVE = 'appearance-none pr-7';
const SELECT =
  'min-w-0 border border-input outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 disabled:cursor-not-allowed disabled:opacity-50';
const SIZES = {
  default: 'h-8 rounded-lg bg-transparent px-2.5 text-sm dark:bg-input/30',
  lg: 'h-12 rounded-xl bg-card px-3 text-sm shadow-xs',
} as const;

interface MonthFieldProps {
  id?: string;
  /** Подпись группы (для скринридера; видимая подпись — снаружи). */
  label: string;
  /** ГГГГ-ММ. */
  value: string;
  onChange: (value: string) => void;
  /** Максимальный допустимый месяц (ГГГГ-ММ). */
  max?: string;
  /** Минимальный допустимый месяц (ГГГГ-ММ). */
  min?: string;
  className?: string;
  invalid?: boolean;
  /** Допускает пустое значение (фильтр «любой месяц»): в списке месяцев появляется «—». */
  allowEmpty?: boolean;
  /** Высота: default — как Input (h-8), lg — как крупные фильтры (h-12). */
  size?: keyof typeof SIZES;
  'aria-invalid'?: boolean | undefined;
}

/** Выбор месяца: русские названия и год; не зависит от языка интерфейса браузера. */
export function MonthField({
  id,
  label,
  value,
  onChange,
  max,
  min,
  className,
  invalid: invalidProp,
  allowEmpty,
  size = 'default',
  'aria-invalid': ariaInvalid,
}: MonthFieldProps) {
  const t = useMessages().common;
  const invalid = invalidProp || ariaInvalid;
  const isEmpty = !!allowEmpty && value === '';
  const year = Number(value.slice(0, 4)) || new Date().getFullYear();
  const month = Number(value.slice(5, 7)) || 1;
  const years = useMemo(() => {
    const now = new Date().getFullYear();
    const lastYear = max ? Number(max.slice(0, 4)) : now + 1;
    const set = new Set<number>();
    const firstYear = min ? Number(min.slice(0, 4)) : now - 5;
    for (let y = Math.min(firstYear, year); y <= Math.max(lastYear, year); y++) set.add(y);
    return [...set];
  }, [max, min, year]);
  const emit = (y: number, mo: number) => onChange(`${y}-${String(mo).padStart(2, '0')}`);
  return (
    <div role="group" aria-label={label} className={cn('flex gap-2', className)}>
      <div className="relative">
        <select
          id={id}
          aria-label={`${label}: ${t.monthWord}`}
          aria-invalid={invalid || undefined}
          className={cn(SELECT, SIZES[size], NATIVE, 'w-36 capitalize')}
          value={isEmpty ? '' : month}
          onChange={(e) =>
            e.target.value === '' ? onChange('') : emit(year, Number(e.target.value))
          }
        >
          {allowEmpty ? <option value="">—</option> : null}
          {RU_MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className={CHEV} />
      </div>
      <div className="relative">
        <select
          aria-label={`${label}: ${t.yearWord}`}
          aria-invalid={invalid || undefined}
          className={cn(SELECT, SIZES[size], NATIVE, 'w-24')}
          disabled={isEmpty}
          value={isEmpty ? '' : year}
          onChange={(e) => emit(Number(e.target.value), month)}
        >
          {isEmpty ? <option value="">—</option> : null}
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className={CHEV} />
      </div>
    </div>
  );
}
