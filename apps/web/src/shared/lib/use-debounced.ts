import { useEffect, useState } from 'react';

/** Значение, обновляющееся не чаще чем раз в `delayMs` (для запросов предпросмотра). */
export function useDebounced<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}
