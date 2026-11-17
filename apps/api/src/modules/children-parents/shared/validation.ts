import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** Буквы любых алфавитов, пробел, дефис, апостроф, точка (двойные фамилии, казахские имена). */
export const PERSON_NAME_PATTERN = /^[\p{L}][\p{L}\p{M}\s'’.-]*$/u;
export const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const trim = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value,
);
const emptyToUndefined = Transform(({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === ''
    ? undefined
    : typeof value === 'string'
      ? value.trim()
      : value,
);

export const PersonName = () =>
  applyDecorators(
    trim,
    IsString(),
    IsNotEmpty({ message: 'Обязательное поле' }),
    MaxLength(100),
    Matches(PERSON_NAME_PATTERN, { message: 'Допустимы буквы, пробел, дефис и апостроф' }),
  );

export const OptionalPersonName = () =>
  applyDecorators(
    emptyToUndefined,
    IsOptional(),
    IsString(),
    MaxLength(100),
    Matches(PERSON_NAME_PATTERN, { message: 'Допустимы буквы, пробел, дефис и апостроф' }),
  );

export const DateOnly = (message = 'Дата в формате ГГГГ-ММ-ДД') =>
  applyDecorators(trim, IsString(), Matches(DATE_ONLY_PATTERN, { message }));

export const OptionalText = (max: number) =>
  applyDecorators(emptyToUndefined, IsOptional(), IsString(), MaxLength(max));

export function isRealDate(value: string): boolean {
  if (!DATE_ONLY_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export { emptyToUndefined, trim };
