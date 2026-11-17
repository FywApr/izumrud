import { useQuery } from '@tanstack/react-query';
import { Check, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { SearchInput } from '@/components/common/SearchInput';
import { cn } from '@/lib/utils';
import { childrenApi, parentsApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';

export interface PickedEntity {
  id: string;
  label: string;
  description?: string;
}

interface EntityPickerProps {
  value: PickedEntity | null;
  onChange: (value: PickedEntity | null) => void;
  placeholder: string;
  search: (query: string) => Promise<PickedEntity[]>;
  queryKey: string;
  excludeIds?: string[];
}

/** Поиск и выбор существующей записи (серверный поиск, debounce в SearchInput). */
function EntityPicker({
  value,
  onChange,
  placeholder,
  search,
  queryKey,
  excludeIds = [],
}: EntityPickerProps) {
  const m = useMessages();
  const [query, setQuery] = useState('');
  const results = useQuery({
    queryKey: [queryKey, query],
    queryFn: () => search(query),
    enabled: query.length >= 2,
    staleTime: 10_000,
  });
  const items = (results.data ?? []).filter((item) => !excludeIds.includes(item.id));

  return (
    <div className="space-y-2">
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={placeholder}
        label={placeholder}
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
            className="text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onChange(null)}
          >
            {m.common.reset}
          </button>
        </div>
      ) : null}
      {query.length >= 2 ? (
        <ul
          role="listbox"
          aria-label={placeholder}
          className="max-h-56 overflow-y-auto rounded-lg border bg-card"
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
                    'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent/60',
                    value?.id === item.id && 'bg-accent',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{item.label}</span>
                    {item.description ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.description}
                      </span>
                    ) : null}
                  </span>
                  {value?.id === item.id ? (
                    <Check className="size-4 text-primary" aria-hidden />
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

export function ParentPicker(
  props: Omit<EntityPickerProps, 'search' | 'queryKey' | 'placeholder'> & { placeholder?: string },
) {
  const m = useMessages();
  return (
    <EntityPicker
      {...props}
      placeholder={props.placeholder ?? m.cp.create.selectParent}
      queryKey="parent-picker"
      search={async (query) => {
        const page = await parentsApi.list({ page: 1, pageSize: 10, search: query });
        return page.items.map((parent) => ({
          id: parent.id,
          label: parent.fullName,
          description: [parent.contacts?.phone, parent.children.map((c) => c.fullName).join(', ')]
            .filter(Boolean)
            .join(' · '),
        }));
      }}
    />
  );
}

export function ChildPicker(props: Omit<EntityPickerProps, 'search' | 'queryKey' | 'placeholder'>) {
  const m = useMessages();
  return (
    <EntityPicker
      {...props}
      placeholder={m.cp.parents.selectChild}
      queryKey="child-picker"
      search={async (query) => {
        const page = await childrenApi.list({ page: 1, pageSize: 10, search: query });
        return page.items.map((child) => ({
          id: child.id,
          label: child.fullName,
          description: `${child.code} · ${child.branches.map((b) => b.name).join(', ')}`,
        }));
      }}
    />
  );
}
