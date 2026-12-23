import { useController, type Control, type FieldPath, type FieldValues } from 'react-hook-form';
import { DateField } from './DateField';
import { DateTimeField } from './DateTimeField';
import { MonthField } from './MonthField';

type DateProps = Omit<Parameters<typeof DateField>[0], 'value' | 'onChange'>;

interface ControlledProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
}

/**
 * DateField для React Hook Form. Подходит как дочерний элемент FormField (получает id и aria-*);
 * значение формы — строка ГГГГ-ММ-ДД, как у type="date".
 */
export function ControlledDateField<T extends FieldValues>({
  control,
  name,
  ...props
}: ControlledProps<T> & DateProps) {
  const { field, fieldState } = useController({ control, name });
  return (
    <DateField
      {...props}
      invalidValue="raw"
      forceValidate={!!fieldState.error}
      onBlur={field.onBlur}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={field.onChange}
    />
  );
}

type MonthProps = Omit<Parameters<typeof MonthField>[0], 'value' | 'onChange'>;

/** MonthField для React Hook Form; значение формы — ГГГГ-ММ, как у type="month". */
export function ControlledMonthField<T extends FieldValues>({
  control,
  name,
  ...props
}: ControlledProps<T> & MonthProps) {
  const { field } = useController({ control, name });
  return (
    <MonthField
      {...props}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={field.onChange}
    />
  );
}

type DateTimeProps = Omit<Parameters<typeof DateTimeField>[0], 'value' | 'onChange'>;

/** DateTimeField для React Hook Form; значение формы — ГГГГ-ММ-ДДTЧЧ:ММ, как у type="datetime-local". */
export function ControlledDateTimeField<T extends FieldValues>({
  control,
  name,
  ...props
}: ControlledProps<T> & DateTimeProps) {
  const { field } = useController({ control, name });
  return (
    <DateTimeField
      {...props}
      value={typeof field.value === 'string' ? field.value : ''}
      onChange={field.onChange}
    />
  );
}
