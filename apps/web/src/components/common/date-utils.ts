/** ГГГГ-ММ-ДД → ДД.ММ.ГГГГ. */
export function isoToRu(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

function validIso(y: number, mo: number, d: number): string | null {
  if (y < 1 || y > 9999) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d)
    return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Текст → ГГГГ-ММ-ДД (проверяется существование даты) либо null.
 * Понимает ДД.ММ.ГГГГ (разделители . / -), 8 цифр подряд ДДММГГГГ, а также ISO ГГГГ-ММ-ДД и ГГГГ.ММ.ДД.
 */
export function ruToIso(text: string): string | null {
  const s = text.trim();
  const iso = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(s);
  if (iso) return validIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const ru = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
  if (ru) return validIso(Number(ru[3]), Number(ru[2]), Number(ru[1]));
  const digits = /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  if (digits) return validIso(Number(digits[3]), Number(digits[2]), Number(digits[1]));
  return null;
}

/**
 * Маска ввода даты: из набранных цифр собирает ДД.ММ.ГГГГ (точки подставляются сами).
 * Вставленные целиком ISO-даты (ГГГГ-ММ-ДД, ГГГГ.ММ.ДД) переводятся в ДД.ММ.ГГГГ.
 * Ручной ввод с короткими группами (1.2.2026) не ломается и остаётся как введён.
 */
export function maskDateInput(raw: string, previous: string): string {
  const pastedIso = /^\s*(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s*$/.exec(raw);
  if (pastedIso) {
    return `${pastedIso[3]!.padStart(2, '0')}.${pastedIso[2]!.padStart(2, '0')}.${pastedIso[1]}`;
  }
  // Пользователь стирает: не навязываем точку обратно, пока он удаляет символы.
  const deleting = raw.length < previous.length;
  // Ручной ввод разделителей между короткими группами (1.2.2026) оставляем как есть.
  if (/^\d[./-]|^\d{2}[./-]\d[./-]/.test(raw)) {
    return raw.slice(0, 10).replace(/[/-]/g, '.');
  }
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  let out = digits.slice(0, 2);
  if (digits.length > 2) out += `.${digits.slice(2, 4)}`;
  if (digits.length > 4) out += `.${digits.slice(4, 8)}`;
  // Точка после полного дня/месяца добавляется сразу при наборе, но не при удалении.
  if (!deleting && (digits.length === 2 || digits.length === 4)) out += '.';
  return out;
}
