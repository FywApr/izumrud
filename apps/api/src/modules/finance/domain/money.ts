import { Prisma } from '../../../generated/prisma/client.js';

/**
 * Деньги — только Decimal (CLAUDE.md, правило 6). Округление — до тиына (2 знака), половина вверх,
 * одинаково в API, UI (строка с сервера) и Excel (значение из того же расчёта).
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;

export const ZERO = new Decimal(0);

export function D(value: Decimal | string | number | null | undefined): Decimal {
  if (value === null || value === undefined) return ZERO;
  return value instanceof Decimal ? value : new Decimal(value);
}

export function round2(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function money(value: Decimal | string | number | null | undefined): string {
  return round2(D(value)).toFixed(2);
}

export function sum(values: readonly (Decimal | string | number | null | undefined)[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.add(D(v)), ZERO);
}

export function minD(a: Decimal, b: Decimal): Decimal {
  return a.lte(b) ? a : b;
}

export function maxD(a: Decimal, b: Decimal): Decimal {
  return a.gte(b) ? a : b;
}

const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

/** Разбор суммы из запроса: положительная, не больше 2 знаков после точки. */
export function parseMoney(raw: string | null | undefined, field = 'amount'): Decimal {
  const value = (raw ?? '').trim().replace(',', '.');
  if (!MONEY_PATTERN.test(value))
    throw new MoneyError(field, 'Укажите сумму: до 2 знаков после точки');
  const parsed = new Decimal(value);
  if (parsed.lte(0)) throw new MoneyError(field, 'Сумма должна быть больше нуля');
  return parsed;
}

export class MoneyError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}
