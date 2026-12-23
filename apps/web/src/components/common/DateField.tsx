import {
  lazy,
  Suspense,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CalendarDays } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';
import { FieldControlContext } from './field-control-context';
import { isoToRu, maskDateInput, ruToIso } from './date-utils';

// Календарь (react-day-picker + локаль) грузится отдельным чанком при первом открытии.
const DateCalendar = lazy(() => import('./DateCalendar'));

interface DateFieldProps {
  id?: string;
  /** Значение в ISO (ГГГГ-ММ-ДД). */
  value: string;
  onChange: (iso: string) => void;
  /** Границы (ГГГГ-ММ-ДД): значение применяется, но вне диапазона показывается текст ошибки. */
  min?: string | undefined;
  max?: string | undefined;
  disabled?: boolean;
  onBlur?: () => void;
  /** Устарело: пустой ввод всегда сбрасывает значение (onChange('')). */
  clearable?: boolean;
  /**
   * Что сообщать форме, пока текст не является датой: пустую строку (по умолчанию) или сам введённый
   * текст — тогда необязательное поле формы тоже не пройдёт проверку и отправка заблокируется.
   */
  invalidValue?: 'empty' | 'raw';
  /** Показывать ошибку ввода сразу (например, после попытки отправки формы). */
  forceValidate?: boolean;
  className?: string;
  'aria-label'?: string | undefined;
  'aria-describedby'?: string | undefined;
  'aria-invalid'?: boolean | undefined;
  'aria-required'?: boolean | undefined;
}

/** Классы раскладки (ширина, flex, отступы) относятся к обёртке, остальные — к самому полю. */
const LAYOUT_CLASS =
  /^(?:[a-z0-9-]+:)*-?(?:w|min-w|max-w|flex|basis|grow|shrink|self|col-span|row-span|justify-self|order|m[trblxy]?)(?:-|$)/;

function splitClassName(className: string | undefined) {
  const wrapper: string[] = [];
  const input: string[] = [];
  for (const token of (className ?? '').split(/\s+/).filter(Boolean)) {
    (LAYOUT_CLASS.test(token) ? wrapper : input).push(token);
  }
  const hasWidth = wrapper.some((t) => /^(?:[a-z0-9-]+:)*w-/.test(t));
  return { wrapper: cn(!hasWidth && 'w-40', wrapper), input: cn(input) };
}

/**
 * Поле даты в российском формате ДД.ММ.ГГГГ (не зависит от языка браузера, в отличие от type="date"):
 * маска с автоточками, ввод 8 цифр и вставка ISO, календарь по кнопке. Введённый текст не теряется:
 * при ошибке поле остаётся с текстом, помечается aria-invalid и показывает сообщение.
 */
export function DateField({
  id,
  value,
  onChange,
  min,
  max,
  className,
  clearable: _clearable,
  invalidValue = 'empty',
  forceValidate,
  disabled,
  onBlur,
  'aria-invalid': ariaInvalid,
  'aria-describedby': describedByProp,
  ...rest
}: DateFieldProps) {
  const t = useMessages().common.dateField;
  const inputRef = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const control = useContext(FieldControlContext);
  const [draft, setDraft] = useState(isoToRu(value));
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState(false);
  // Последнее значение, которое поле само сообщило наружу; отличие — внешний сброс/изменение.
  const [lastEmitted, setLastEmitted] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== lastEmitted) {
      setLastEmitted(value);
      setDraft(isoToRu(value));
      setTouched(false);
    }
  }

  const emit = (next: string) => {
    setLastEmitted(next);
    if (next !== value) onChange(next);
  };

  const parsed = draft === '' ? '' : ruToIso(draft);
  const looksComplete = /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$/.test(draft);
  const showParseError =
    parsed === null && !open && (touched || draft.length >= 10 || !!forceValidate);
  const parseMessage = showParseError ? (looksComplete ? t.notInCalendar : t.format) : null;
  let rangeMessage: string | null = null;
  if (parsed) {
    if (min && parsed < min) rangeMessage = t.notBefore(isoToRu(min));
    else if (max && parsed > max) rangeMessage = t.notAfter(isoToRu(max));
  }
  const message = parseMessage ?? rangeMessage;
  // Пока текст не дата, форме сообщаем «пустое» сообщение: ошибка схемы («Укажите дату») не показывается
  // поверх незаконченного ввода, а после ухода из поля её заменяет понятная ошибка формата.
  const reported = message ?? (parsed === null ? '' : null);

  const reportMessage = control?.reportMessage;
  useEffect(() => {
    reportMessage?.(reported);
    return () => reportMessage?.(null);
  }, [reported, reportMessage]);

  const applyText = (text: string) => {
    setDraft(text);
    const iso = text === '' ? '' : ruToIso(text);
    if (iso !== null) emit(iso);
    else emit(invalidValue === 'raw' ? text : '');
  };

  const { wrapper, input } = splitClassName(className);
  const describedBy =
    [describedByProp, message && !control ? messageId : null].filter(Boolean).join(' ') ||
    undefined;
  const inline: ReactNode =
    message && !control ? (
      <p
        id={messageId}
        role="alert"
        className="mt-1 w-max max-w-[min(18rem,85vw)] text-xs font-medium text-destructive"
      >
        {message}
      </p>
    ) : null;

  return (
    <div className={cn('relative', wrapper)}>
      <div
        className="relative"
        onBlur={(e) => {
          // Ввод считается законченным, когда фокус ушёл из поля вместе с кнопкой календаря.
          if (open || e.currentTarget.contains(e.relatedTarget)) return;
          setTouched(true);
          onBlur?.();
        }}
      >
        <Input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="ДД.ММ.ГГГГ"
          maxLength={10}
          className={cn(input, 'pr-9')}
          value={draft}
          disabled={disabled}
          aria-invalid={!!message || ariaInvalid || undefined}
          aria-describedby={describedBy}
          {...rest}
          onChange={(e) => applyText(maskDateInput(e.target.value, draft))}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text').trim();
            if (!text) return;
            e.preventDefault();
            applyText(maskDateInput(text, ''));
          }}
          onBlur={() => {
            const iso = ruToIso(draft);
            // Нормализуем короткую запись (1.2.2026 → 01.02.2026); непонятный текст не трогаем.
            if (iso && isoToRu(iso) !== draft) setDraft(isoToRu(iso));
          }}
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={t.openCalendar}
              className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
            >
              <CalendarDays className="size-4" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            collisionPadding={8}
            className="w-auto p-2"
            aria-label={t.calendar}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              inputRef.current?.focus();
            }}
          >
            {open ? (
              <Suspense fallback={<div className="h-72 w-64" aria-busy="true" />}>
                <DateCalendar
                  value={parsed ?? ''}
                  min={min}
                  max={max}
                  onSelect={(iso) => {
                    setTouched(true);
                    applyText(isoToRu(iso));
                    setOpen(false);
                  }}
                />
              </Suspense>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
      {inline}
    </div>
  );
}
