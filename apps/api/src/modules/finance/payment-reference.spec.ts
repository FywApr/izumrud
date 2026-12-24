import { describe, expect, it } from 'vitest';
import { normalizeReference } from './payments.service.js';

describe('normalizeReference (Ф8)', () => {
  const kaspi = { name: 'Kaspi', requiresReference: true };
  const cash = { name: 'Наличные', requiresReference: false };

  it('способ с requiresReference без номера — ошибка валидации по полю externalReference', () => {
    expect(() => normalizeReference(kaspi, '  ')).toThrow(/Ошибка валидации/);
    try {
      normalizeReference(kaspi, undefined);
    } catch (error) {
      expect((error as { details?: { field: string }[] }).details?.[0]?.field).toBe(
        'externalReference',
      );
    }
  });
  it('номер обрезается по краям и принимается', () => {
    expect(normalizeReference(kaspi, '  QR-123  ')).toBe('QR-123');
  });
  it('способ без требования: номер необязателен', () => {
    expect(normalizeReference(cash, null)).toBeNull();
    expect(normalizeReference(cash, 'abc')).toBe('abc');
  });
  it('длиннее 100 символов — ошибка', () => {
    expect(() => normalizeReference(cash, 'x'.repeat(101))).toThrow();
    expect(normalizeReference(cash, 'x'.repeat(100))).toHaveLength(100);
  });
});
