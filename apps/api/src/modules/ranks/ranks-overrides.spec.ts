import { describe, expect, it } from 'vitest';
import { mergeOverrides, parseOverrides } from './ranks.service.js';

describe('ручные поля документов на разряды', () => {
  it('принимает только ключи из белого списка и обрезает пробелы', () => {
    expect(parseOverrides({ 'rank.addressee': '  Председателю  ' })).toEqual({
      'rank.addressee': 'Председателю',
    });
    expect(() => parseOverrides({ 'child.iin': '1' })).toThrow();
    expect(() => parseOverrides({ 'rank.result': 5 })).toThrow();
    expect(() => parseOverrides({ 'rank.result': 'x'.repeat(501) })).toThrow();
    expect(() => parseOverrides([])).toThrow();
    expect(parseOverrides(undefined)).toEqual({});
  });

  it('пустая строка и null снимают значение', () => {
    expect(parseOverrides({ 'rank.result': '  ' })).toEqual({ 'rank.result': null });
    expect(
      mergeOverrides({ 'rank.result': 'a', 'rank.requested': 'b' }, { 'rank.result': null }),
    ).toEqual({
      'rank.requested': 'b',
    });
    expect(mergeOverrides(null, { 'rank.result': 'x' })).toEqual({ 'rank.result': 'x' });
  });
});
