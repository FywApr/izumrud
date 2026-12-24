/**
 * Маска телефона +7 (XXX) XXX-XX-XX (К1, Доработки 17.12.2026). Сервер принимает номер нового
 * родителя только в виде `+7XXXXXXXXXX` (^\+7\d{10}$ после нормализации).
 */
const MAX_LOCAL_DIGITS = 10;

/** Десять цифр номера без кода страны; лишнее отбрасывается. */
export function localPhoneDigits(raw: string): string {
  const trimmed = raw.trimStart();
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+7')) digits = digits.slice(1);
  else if (digits.length >= 11 && (digits[0] === '7' || digits[0] === '8'))
    digits = digits.slice(1);
  return digits.slice(0, MAX_LOCAL_DIGITS);
}

/** Значение для поля ввода: «+7 (701) 123-45-67»; пустой ввод остаётся пустым. */
export function formatRuPhone(raw: string): string {
  const d = localPhoneDigits(raw);
  if (d === '') return '';
  let out = `+7 (${d.slice(0, 3)}`;
  if (d.length >= 3) out += ')';
  if (d.length > 3) out += ` ${d.slice(3, 6)}`;
  if (d.length > 6) out += `-${d.slice(6, 8)}`;
  if (d.length > 8) out += `-${d.slice(8, 10)}`;
  return out;
}

/** Номер полный: ровно 10 цифр после +7. */
export function isCompleteRuPhone(raw: string): boolean {
  return localPhoneDigits(raw).length === MAX_LOCAL_DIGITS;
}

/** Формат для отправки на сервер: `+7XXXXXXXXXX`. */
export function toApiRuPhone(raw: string): string {
  return `+7${localPhoneDigits(raw)}`;
}
