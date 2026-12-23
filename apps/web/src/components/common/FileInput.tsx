import {
  useEffect,
  useImperativeHandle,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type Ref,
} from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMessages } from '@/shared/i18n';

export interface FileInputProps {
  id?: string | undefined;
  name?: string | undefined;
  accept?: string | undefined;
  multiple?: boolean | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  className?: string | undefined;
  'aria-invalid'?: boolean | 'true' | 'false' | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: boolean | 'true' | 'false' | undefined;
  'aria-label'?: string | undefined;
  'data-testid'?: string | undefined;
  onBlur?: (() => void) | undefined;
  /** Тот же ChangeEvent, что и у нативного input: e.target.files — FileList. */
  onChange?: ((e: ChangeEvent<HTMLInputElement>) => void) | undefined;
  /**
   * Необязательное управляемое значение. Когда родитель сбрасывает его в null/пусто,
   * выбор в нативном поле тоже очищается (после отправки формы и т.п.).
   */
  value?: File | readonly File[] | null | undefined;
  /** Ref на настоящий input (например, для ручного сброса value). */
  inputRef?: Ref<HTMLInputElement> | undefined;
}

/**
 * Поле выбора файла на русском: кнопка «Выбрать файл» + имя выбранного файла + «×».
 * Настоящий input скрыт визуально, но остаётся в дереве доступности (метка, фокус с клавиатуры).
 */
export function FileInput({
  id,
  name,
  accept,
  multiple,
  disabled,
  required,
  className,
  onBlur,
  onChange,
  value,
  inputRef,
  ...aria
}: FileInputProps) {
  const t = useMessages().common.fileInput;
  const autoId = useId();
  const inputId = id ?? autoId;
  const statusId = `${inputId}-status`;
  const el = useRef<HTMLInputElement | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  useImperativeHandle(inputRef, () => el.current as HTMLInputElement);

  const sync = () => setPicked(Array.from(el.current?.files ?? []).map((f) => f.name));

  // Внешний сброс: value=null/[] очищает и нативное поле.
  useEffect(() => {
    if (value === undefined) return;
    const empty = value === null || (Array.isArray(value) && value.length === 0);
    if (empty && el.current && el.current.value !== '') el.current.value = '';
  }, [value]);

  const fire = () => el.current?.dispatchEvent(new Event('change', { bubbles: true }));

  const clear = () => {
    if (!el.current) return;
    el.current.value = '';
    setPicked([]);
    fire();
    el.current.focus();
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (disabled || !el.current) return;
    const dropped = e.dataTransfer.files;
    if (!dropped.length) return;
    const dt = new DataTransfer();
    const files = multiple ? Array.from(dropped) : [dropped[0] as File];
    for (const f of files) dt.items.add(f);
    el.current.files = dt.files;
    sync();
    fire();
  };

  const names =
    value === undefined
      ? picked
      : value === null
        ? []
        : Array.isArray(value)
          ? value.map((f: File) => f.name)
          : [(value as File).name];
  const has = names.length > 0;
  const text = has
    ? names.length === 1
      ? (names[0] as string)
      : `${t.count(names.length)}: ${names.join(', ')}`
    : multiple
      ? t.noneMany
      : t.none;

  return (
    <div
      className={cn(
        'relative flex min-h-8 min-w-0 items-center gap-2 rounded-lg',
        dragging && 'ring-2 ring-ring/50',
        className,
      )}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <input
        ref={el}
        id={inputId}
        name={name}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        required={required}
        className="peer sr-only"
        aria-invalid={aria['aria-invalid']}
        aria-required={aria['aria-required']}
        aria-label={aria['aria-label']}
        data-testid={aria['data-testid']}
        aria-describedby={[aria['aria-describedby'], statusId].filter(Boolean).join(' ')}
        onBlur={onBlur}
        onChange={(e) => {
          sync();
          onChange?.(e);
        }}
      />
      <span
        aria-hidden
        onClick={() => !disabled && el.current?.click()}
        className={cn(
          'inline-flex h-8 shrink-0 cursor-pointer items-center rounded-lg border border-input bg-background px-2.5 text-sm font-medium whitespace-nowrap transition-colors select-none hover:bg-muted',
          'peer-focus-visible:border-ring peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50',
          'peer-aria-[invalid=true]:border-destructive peer-aria-[invalid=true]:ring-3 peer-aria-[invalid=true]:ring-destructive/20',
          'peer-disabled:pointer-events-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        )}
      >
        {multiple ? t.chooseMany : t.choose}
      </span>
      <span
        id={statusId}
        className={cn(
          'min-w-0 flex-1 truncate text-sm',
          has ? 'text-foreground' : 'text-muted-foreground',
        )}
        title={has ? names.join(', ') : undefined}
      >
        {text}
      </span>
      {has && !disabled ? (
        <button
          type="button"
          aria-label={multiple ? t.removeMany : t.remove}
          onClick={clear}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
