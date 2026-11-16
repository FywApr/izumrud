import { Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  /** Задержка перед вызовом onChange, мс (снижает нагрузку на API). */
  debounceMs?: number;
  className?: string;
}

/**
 * Поле поиска с debounce. Значение поиска не сохраняется в localStorage и не логируется
 * (может содержать персональные данные: ФИО, телефон, ИИН).
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  debounceMs = 350,
  className,
}: SearchInputProps) {
  const m = useMessages();
  const [draft, setDraft] = useState(value);
  const [syncedValue, setSyncedValue] = useState(value);
  // Синхронизация с внешним значением (сброс фильтров, навигация) без setState в эффекте.
  if (value !== syncedValue) {
    setSyncedValue(value);
    setDraft(value);
  }

  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(() => onChange(draft.trim()), debounceMs);
    return () => clearTimeout(timer);
  }, [draft, value, onChange, debounceMs]);

  return (
    <div className={cn('relative w-full sm:max-w-xs', className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={placeholder ?? m.common.search}
        aria-label={label ?? placeholder ?? m.common.search}
        className="pr-8 pl-8"
        autoComplete="off"
      />
      {draft ? (
        <button
          type="button"
          onClick={() => {
            setDraft('');
            onChange('');
          }}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          aria-label={m.common.reset}
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
