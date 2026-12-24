import { describe, expect, it } from 'vitest';
import { humanizeDescription } from './finance-utils';

describe('humanizeDescription', () => {
  it('даты и периоды — по-человечески', () => {
    expect(humanizeDescription('Оплата (Kaspi) от 2026-12-24')).toBe(
      'Оплата (Kaspi) от 24.12.2026',
    );
    expect(humanizeDescription('Начисление Тариф за 2026-12')).toBe(
      'Начисление Тариф за декабрь 2026 г.',
    );
  });
  it('номера и суммы не трогает', () => {
    expect(humanizeDescription('Распределение оплаты PM-000040 в CH-000169')).toBe(
      'Распределение оплаты PM-000040 в CH-000169',
    );
  });
});
