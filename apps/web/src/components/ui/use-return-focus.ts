import { useRef } from 'react';

type FocusHandler = ((event: Event) => void) | undefined;

/**
 * Возврат фокуса после закрытия окна. Radix возвращает фокус только на `DialogTrigger`; окна, открытые
 * обычной кнопкой (open-state снаружи) или смонтированные условно, оставляли фокус на `body`.
 * Запоминаем элемент, на котором был фокус в момент открытия, и возвращаем его, если он ещё в документе;
 * иначе — стандартное поведение Radix (фокус на триггер). Обработчики вызывающего кода сохраняются.
 */
export function useReturnFocus(onOpenAutoFocus: FocusHandler, onCloseAutoFocus: FocusHandler) {
  const returnTo = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      const target = returnTo.current;
      returnTo.current = null;
      if (target?.isConnected) {
        event.preventDefault();
        target.focus();
      }
    },
  };
}
