import type { RankChildOption, RankChildSearchScope } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { rankDate } from './rank-logic';
import { childSearchOptions } from './use-coach-link';

interface Props {
  selectedIds: ReadonlySet<string>;
  onAdd: (child: RankChildOption) => void;
}

/** Поиск детей: по умолчанию дети своих групп; «Показать всех детей» расширяет область поиска. */
export function RankChildPicker({ selectedIds, onAdd }: Props) {
  const m = useMessages().ranks.form;
  const loading = useMessages().common.loading;
  const [scope, setScope] = useState<RankChildSearchScope>('own');
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  const search = useQuery(childSearchOptions(scope, debounced));
  const forbidden = search.isError && toApiError(search.error).status === 403;
  return (
    <section className="surface space-y-3 p-4" aria-label={m.children}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1.5">
          <Label htmlFor="rank-child-search">{m.search}</Label>
          <Input
            id="rank-child-search"
            type="search"
            value={text}
            placeholder={m.searchPlaceholder}
            maxLength={100}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <Checkbox
            checked={scope === 'all'}
            onCheckedChange={(c) => setScope(c === true ? 'all' : 'own')}
          />
          {m.scopeAll}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        {scope === 'all' ? m.scopeHintAll : m.scopeHintOwn}
      </p>
      {search.isError ? (
        <ErrorState
          title={forbidden ? m.notLinkedTitle : m.searchError}
          error={search.error}
          onRetry={forbidden ? undefined : () => void search.refetch()}
          className="py-6"
        />
      ) : search.isPending ? (
        <p className="text-sm text-muted-foreground" role="status">
          {loading}
        </p>
      ) : search.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.searchEmpty}</p>
      ) : (
        <ul
          className="max-h-72 divide-y overflow-y-auto rounded-lg border"
          aria-label={m.searchResults}
        >
          {search.data.map((child) => {
            const added = selectedIds.has(child.id);
            return (
              <li key={child.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{child.fullName}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {child.code} · {rankDate(child.birthDate)}
                    {child.branchNames.length ? ` · ${child.branchNames.join(', ')}` : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={added}
                  onClick={() => onAdd(child)}
                  aria-label={`${added ? m.added : m.add}: ${child.fullName}`}
                >
                  {added ? (
                    m.added
                  ) : (
                    <>
                      <Plus aria-hidden />
                      {m.add}
                    </>
                  )}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
