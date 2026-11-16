import { DEFAULT_LOCALE } from '@izumrud/shared';
import { ru, type Messages } from './ru';

/**
 * Минимальная инфраструктура локализации: словарь на язык + единая точка доступа.
 * Сейчас поддерживается только русский; казахский/английский добавляются новым словарём.
 */
const dictionaries: Record<string, Messages> = { ru };

export const locale = DEFAULT_LOCALE;

export function useMessages(): Messages {
  return dictionaries[locale.split('-')[0] ?? 'ru'] ?? ru;
}

export { ru };
export type { Messages };
