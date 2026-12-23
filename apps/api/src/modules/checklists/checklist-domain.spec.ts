import { describe, expect, it } from 'vitest';
import {
  isAnswered,
  ratingPlaceholder,
  validateAnswer,
  validateStructure,
  type StoredAnswerFacts,
} from './checklist-domain.js';

const base: StoredAnswerFacts = {
  valueBool: null,
  valueText: null,
  valueDate: null,
  valueOption: null,
  comment: null,
  verdict: null,
  signatureKind: null,
  photos: 0,
  signatureFiles: 0,
};

describe('validateStructure', () => {
  it('отклоняет пустую структуру, SELECT без вариантов и дубли вариантов', () => {
    expect(validateStructure([])).not.toHaveLength(0);
    const issues = validateStructure([
      {
        title: 'Раздел',
        items: [
          { title: 'A', answerType: 'SELECT', required: true, options: ['x'] },
          { title: 'B', answerType: 'SELECT', required: true, options: ['x', 'x'] },
          { title: 'C', answerType: 'TEXT', required: false, options: ['x'] },
        ],
      },
    ]);
    expect(issues.map((i) => i.field)).toEqual([
      'sections[0].items[0].options',
      'sections[0].items[1].options',
      'sections[0].items[2].options',
    ]);
  });
  it('принимает корректную структуру', () => {
    expect(
      validateStructure([
        {
          title: 'Раздел',
          items: [
            {
              title: 'A',
              answerType: 'SELECT',
              required: true,
              options: ['да', 'нет'],
              weight: '1.5',
            },
          ],
        },
      ]),
    ).toEqual([]);
  });
});

describe('validateAnswer', () => {
  it('проверяет тип значения и список вариантов', () => {
    const select = { answerType: 'SELECT' as const, options: ['a', 'b'] };
    expect(validateAnswer(select, { valueOption: 'c' }, 'GENERAL')).toHaveLength(1);
    expect(validateAnswer(select, { valueOption: 'a' }, 'GENERAL')).toHaveLength(0);
    expect(validateAnswer(select, { valueBool: true }, 'GENERAL')).toHaveLength(1);
    expect(
      validateAnswer({ answerType: 'DATE', options: [] }, { valueDate: '2026-02-30' }, 'GENERAL'),
    ).toHaveLength(1);
    expect(
      validateAnswer({ answerType: 'TEXT', options: [] }, { verdict: 'PASS' }, 'GENERAL'),
    ).toHaveLength(1);
    expect(
      validateAnswer({ answerType: 'TEXT', options: [] }, { verdict: 'PASS' }, 'AUDIT'),
    ).toHaveLength(0);
  });
});

describe('isAnswered', () => {
  it('по типам', () => {
    expect(isAnswered('CHECKBOX', { ...base, valueBool: false }, 'GENERAL')).toBe(false);
    expect(isAnswered('CHECKBOX', { ...base, valueBool: true }, 'GENERAL')).toBe(true);
    expect(isAnswered('TEXT', { ...base, valueText: '  ' }, 'GENERAL')).toBe(false);
    expect(isAnswered('PHOTO', base, 'GENERAL')).toBe(false);
    expect(isAnswered('PHOTO', { ...base, photos: 1 }, 'GENERAL')).toBe(true);
    expect(isAnswered('SIGNATURE', { ...base, signatureKind: 'DRAWN_IMAGE' }, 'GENERAL')).toBe(
      false,
    );
    expect(isAnswered('SIGNATURE', { ...base, signatureKind: 'ACKNOWLEDGEMENT' }, 'GENERAL')).toBe(
      true,
    );
    expect(isAnswered('TEXT', { ...base, verdict: 'FAIL' }, 'AUDIT')).toBe(true);
    expect(isAnswered('TEXT', { ...base, verdict: 'FAIL' }, 'GENERAL')).toBe(false);
  });
});

describe('ratingPlaceholder', () => {
  it('никогда не возвращает число', () => {
    expect(ratingPlaceholder(true)).toMatchObject({ value: null, status: 'METHODOLOGY_PENDING' });
    expect(ratingPlaceholder(false)).toMatchObject({ value: null, status: 'NOT_DEFINED' });
  });
});
