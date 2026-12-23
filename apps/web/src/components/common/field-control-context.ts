import { createContext } from 'react';

/**
 * Контекст FormField: управляемое поле (например, DateField) сообщает собственную ошибку ввода,
 * чтобы она показывалась одним сообщением под полем вместо ошибки схемы («Укажите дату»).
 */
export interface FieldControlContextValue {
  /** Текст ошибки; '' — подавить ошибку схемы; null — нет собственного сообщения. */
  reportMessage: (message: string | null) => void;
}

export const FieldControlContext = createContext<FieldControlContextValue | null>(null);
