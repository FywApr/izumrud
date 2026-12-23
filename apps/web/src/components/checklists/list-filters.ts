import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

/** Фильтры списка: значения строками; смена любого фильтра (кроме страницы) возвращает на первую страницу. */
export interface ListFilters {
  get: (key: string) => string;
  set: (patch: Record<string, string | undefined>) => void;
  page: number;
  pageSize: number;
}

const ALL = '__all__';

function normalize(patch: Record<string, string | undefined>) {
  return Object.entries(patch).map(
    ([k, v]) => [k, v === undefined || v === '' || v === ALL ? null : v] as const,
  );
}

function numbers(get: (k: string) => string) {
  return {
    page: Math.max(1, Number(get('page') || 1) || 1),
    pageSize: Math.min(100, Math.max(1, Number(get('pageSize') || 20) || 20)),
  };
}

/** Фильтры в адресной строке (страница раздела): ссылка воспроизводит вид списка. */
export function useUrlFilters(): ListFilters {
  const [params, setParams] = useSearchParams();
  const get = useCallback((key: string) => params.get(key) ?? '', [params]);
  const set = useCallback(
    (patch: Record<string, string | undefined>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of normalize(patch)) {
        if (v === null) next.delete(k);
        else next.set(k, v);
      }
      if (!('page' in patch)) next.delete('page');
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  return useMemo(() => ({ get, set, ...numbers(get) }), [get, set]);
}

/** Фильтры в состоянии компонента (вкладка внутри карточки, где адресная строка занята выбором вкладки). */
export function useLocalFilters(): ListFilters {
  const [values, setValues] = useState<Record<string, string>>({});
  const get = useCallback((key: string) => values[key] ?? '', [values]);
  const set = useCallback((patch: Record<string, string | undefined>) => {
    setValues((prev) => {
      const next = { ...prev };
      for (const [k, v] of normalize(patch)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      if (!('page' in patch)) delete next.page;
      return next;
    });
  }, []);
  return useMemo(() => ({ get, set, ...numbers(get) }), [get, set]);
}

export { ALL as ALL_VALUE };
