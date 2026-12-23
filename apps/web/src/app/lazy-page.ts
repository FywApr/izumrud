import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * Ленивая загрузка страницы с именованным экспортом: код страницы грузится при первом переходе.
 * Ошибка загрузки чанка (например, после выкладки новой версии) всплывает в errorElement маршрута.
 */
export function lazyPage<M, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
): LazyExoticComponent<M[K] extends ComponentType<infer P> ? ComponentType<P> : never> {
  return lazy(async () => {
    const mod = await load();
    return { default: mod[name] } as never;
  });
}

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /unable to preload css/i,
  /loading chunk .* failed/i,
];

/** Ошибка загрузки динамически импортируемого модуля (устаревший чанк, обрыв сети). */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'ChunkLoadError') return true;
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(error.message));
}
