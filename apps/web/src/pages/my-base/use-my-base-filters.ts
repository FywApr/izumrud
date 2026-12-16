import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { parseFilters } from './my-base-logic';

export type Patch = Partial<Record<string, string | undefined>>;

/** Обновление URL-фильтров: смена любого фильтра, кроме страницы, сбрасывает страницу. */
export function useMyBaseFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const update = (patch: Patch) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === '') next.delete(key);
          else next.set(key, value);
        }
        if (!('page' in patch)) next.delete('page');
        return next;
      },
      { replace: false },
    );
  return { filters, update };
}
