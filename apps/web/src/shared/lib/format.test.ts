import { describe, expect, it } from 'vitest';
import { safeReturnTo } from '@/shared/auth/route-guards';
import { formatDate, formatDateTime, formatMoney, formatPercent, initials } from './format';

describe('format (Казахстан)', () => {
  it('отображает время в явной зоне Asia/Almaty (UTC+5), а не в зоне браузера', () => {
    expect(formatDateTime('2026-03-01T19:30:00.000Z')).toBe('02.03.2026, 00:30');
    expect(formatDate('2026-03-01T19:30:00.000Z')).toBe('02.03.2026');
    expect(formatDateTime('2026-03-01T19:30:00.000Z', { timeZone: 'UTC' })).toBe(
      '01.03.2026, 19:30',
    );
  });

  it('форматирует суммы в тенге из строкового decimal без потери точности', () => {
    const formatted = formatMoney('1234567.89');
    expect(formatted.replace(/\s/g, ' ')).toMatch(/1 234 567,89/);
    expect(formatted).toMatch(/₸|KZT/);
    expect(formatMoney('not-a-number')).toBe('—');
    expect(formatMoney(null)).toBe('—');
  });

  it('пустые значения', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('garbage')).toBe('—');
    expect(initials('Тестовый Пользователь')).toBe('ТП');
  });
});

describe('formatPercent', () => {
  it('десятичная запятая и знак процента; пустое значение — прочерк', () => {
    expect(formatPercent('71.5').replace(/\s/g, ' ')).toBe('71,5 %');
    expect(formatPercent('90.0').replace(/\s/g, ' ')).toBe('90 %');
    expect(formatPercent('12.345').replace(/\s/g, ' ')).toBe('12,35 %');
    expect(formatPercent(null)).toBe('—');
  });
});

describe('safeReturnTo', () => {
  it('разрешает только относительные пути приложения', () => {
    expect(safeReturnTo('/settings?tab=1')).toBe('/settings?tab=1');
    expect(safeReturnTo('https://evil.example')).toBe('/');
    expect(safeReturnTo('//evil.example')).toBe('/');
    expect(safeReturnTo('/\\evil.example')).toBe('/');
    expect(safeReturnTo(null)).toBe('/');
  });
});
