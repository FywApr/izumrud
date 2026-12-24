import { describe, expect, it } from 'vitest';
import { formatRuPhone, isCompleteRuPhone, toApiRuPhone } from './phone-mask';

describe('phone-mask', () => {
  it('форматирует по мере ввода', () => {
    expect(formatRuPhone('7')).toBe('+7 (7');
    expect(formatRuPhone('+7 (7')).toBe('+7 (7');
    expect(formatRuPhone('7011')).toBe('+7 (701) 1');
    expect(formatRuPhone('+7 (701) 123-45-67')).toBe('+7 (701) 123-45-67');
  });
  it('стирание до префикса очищает поле', () => {
    expect(formatRuPhone('+7 (')).toBe('');
    expect(formatRuPhone('')).toBe('');
  });
  it('вставка 8 701… и +7701… даёт тот же номер', () => {
    expect(toApiRuPhone('8 701 123 45 67')).toBe('+77011234567');
    expect(toApiRuPhone('+77011234567')).toBe('+77011234567');
    expect(toApiRuPhone('87011234567')).toBe('+77011234567');
  });
  it('полнота номера', () => {
    expect(isCompleteRuPhone('+7 (701) 123-45')).toBe(false);
    expect(isCompleteRuPhone('+7 (701) 123-45-67')).toBe(true);
  });
});
