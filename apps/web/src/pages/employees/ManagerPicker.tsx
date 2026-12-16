import { useQuery } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { SearchInput } from '@/components/common/SearchInput';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { searchManagers } from './employee-queries';

export interface PickedEmployee {
  id: string;
  label: string;
  description?: string;
}

/** Поиск руководителя среди действующих сотрудников (серверный поиск, область проверяет API). */
export function ManagerPicker({
  value,
  onChange,
  label,
  excludeId,
}: {
  value: PickedEmployee | null;
  onChange: (value: PickedEmployee | null) => void;
  label: string;
  excludeId?: string;
}) {
  const m = useMessages();
  const [query, setQuery] = useState('');
  const results = useQuery({
    queryKey: ['employees', 'manager-search', query],
    queryFn: () => searchManagers(query),
    enabled: query.length >= 2,
    staleTime: 10_000,
  });
  const items = (results.data ?? []).filter((i) => i.id !== excludeId);
  return (
    <div className="space-y-2">
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={label}
        label={label}
        className="sm:max-w-none"
      />
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/40 bg-accent/40 px-3 py-2 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium">{value.label}</span>
            {value.description ? (
              <span className="block truncate text-xs text-muted-foreground">
                {value.description}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            className="text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            onClick={() => onChange(null)}
          >
            {m.common.reset}
          </button>
        </div>
      ) : null}
      {query.length >= 2 ? (
        <ul
          role="listbox"
          aria-label={label}
          className="max-h-48 overflow-y-auto rounded-lg border bg-card"
        >
          {results.isFetching ? (
            <li className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> {m.common.loading}
            </li>
          ) : items.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">{m.common.noData}</li>
          ) : (
            items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={value?.id === item.id}
                  onClick={() => onChange(item)}
                  className={cn(
                    'flex w-full flex-col px-3 py-2 text-left text-sm hover:bg-accent/60 focus-visible:bg-accent focus-visible:outline-none',
                    value?.id === item.id && 'bg-accent',
                  )}
                >
                  <span className="truncate font-medium">{item.label}</span>
                  {item.description ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {item.description}
                    </span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
