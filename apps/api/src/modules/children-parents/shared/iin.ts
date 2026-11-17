/**
 * ИИН Республики Казахстан: 12 цифр, YYMMDD + цифра века/пола + порядковый номер + контрольная цифра.
 * Проверяются формат, корректность месяца/дня и контрольная цифра по официальному алгоритму
 * (веса 1..11; при остатке 10 — веса 3..11,1,2; повторный остаток 10 — ИИН недействителен).
 * Совпадение с датой рождения ребёнка не проверяется — правило не определено ТЗ (Q-C3).
 */
const WEIGHTS_1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const WEIGHTS_2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];

export function iinCheckDigit(first11: readonly number[]): number | null {
  const sum = (weights: number[]) =>
    weights.reduce((acc, weight, index) => acc + weight * (first11[index] ?? 0), 0) % 11;
  let control = sum(WEIGHTS_1);
  if (control === 10) {
    control = sum(WEIGHTS_2);
    if (control === 10) return null;
  }
  return control;
}

export function isValidIin(value: string): boolean {
  if (!/^\d{12}$/.test(value)) return false;
  const digits = value.split('').map(Number);
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const control = iinCheckDigit(digits.slice(0, 11));
  return control !== null && control === digits[11];
}
