import type { ComponentProps } from 'react';
import { Controller, type Control, type FieldValues, type Path } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { formatRuPhone } from '@/shared/lib/phone-mask';

type Props<T extends FieldValues> = Omit<
  ComponentProps<typeof Input>,
  'value' | 'onChange' | 'name' | 'defaultValue'
> & {
  control: Control<T>;
  name: Path<T>;
};

/** Поле телефона с маской «+7 (XXX) XXX-XX-XX»; в форме хранится отформатированное значение. */
export function MaskedPhoneInput<T extends FieldValues>({ control, name, ...rest }: Props<T>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          placeholder="+7 (7XX) XXX-XX-XX"
          maxLength={18}
          {...rest}
          name={field.name}
          ref={field.ref}
          value={(field.value as string | undefined) ?? ''}
          onBlur={field.onBlur}
          onChange={(e) => field.onChange(formatRuPhone(e.target.value))}
        />
      )}
    />
  );
}
