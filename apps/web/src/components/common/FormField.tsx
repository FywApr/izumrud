import {
  cloneElement,
  isValidElement,
  useId,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { FieldError } from 'react-hook-form';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { FieldControlContext } from './field-control-context';

interface FormFieldProps {
  label: string;
  /** Поле формы (Input/Select…). Получает id и aria-атрибуты автоматически. */
  children: ReactElement<Record<string, unknown>>;
  error?: FieldError | string;
  description?: ReactNode;
  required?: boolean;
  className?: string;
  /** Дополнительный элемент рядом с полем (например, кнопка показа пароля). */
  trailing?: ReactNode;
}

/** Обёртка поля для React Hook Form: подпись, подсказка, сообщение об ошибке и aria-связи. */
export function FormField({
  label,
  children,
  error,
  description,
  required,
  className,
  trailing,
}: FormFieldProps) {
  const id = useId();
  const errorId = `${id}-error`;
  const descriptionId = `${id}-description`;
  const [controlMessage, setControlMessage] = useState<string | null>(null);
  const controlContext = useMemo(() => ({ reportMessage: setControlMessage }), []);
  // Пустая строка от поля — «ошибку схемы не показывать» (ввод не закончен); null — своего мнения нет.
  const message =
    controlMessage !== null
      ? controlMessage || undefined
      : typeof error === 'string'
        ? error
        : error?.message;
  const describedBy =
    [description ? descriptionId : null, message ? errorId : null].filter(Boolean).join(' ') ||
    undefined;

  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        'aria-invalid': message ? true : undefined,
        'aria-describedby': describedBy,
        'aria-required': required || undefined,
      })
    : children;

  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span aria-hidden className="text-destructive">
            *
          </span>
        ) : null}
      </Label>
      <div className="relative">
        <FieldControlContext.Provider value={controlContext}>
          {control}
        </FieldControlContext.Provider>
        {trailing}
      </div>
      {description ? (
        <p id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {message ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
