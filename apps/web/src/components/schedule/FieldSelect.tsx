import { useId } from 'react';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** Выпадающий список формы с подписью (доступное имя для тестов и скринридеров). */
export function FieldSelect({
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled,
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; detail?: string }[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label
        htmlFor={id}
        className={required ? "after:text-destructive after:content-['*']" : undefined}
      >
        {label}
      </Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          id={id}
          aria-label={label}
          aria-required={required || undefined}
          className="w-full min-w-0 max-w-full"
        >
          <SelectValue
            placeholder={placeholder ?? '—'}
            className="block! min-w-0 flex-1 truncate text-left"
          />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} detail={o.detail}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
