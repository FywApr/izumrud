import { describe, expect, it } from 'vitest';
import {
  attemptPassed,
  formatHundredths,
  gradeAttempt,
  isCourseComplete,
  isOverdue,
  validateAnswerShape,
  validateTestDraft,
  type GradingQuestion,
} from './academy-domain.js';

const Q: GradingQuestion[] = [
  {
    id: 'q1',
    kind: 'SINGLE',
    options: [
      { id: 'a', isCorrect: true },
      { id: 'b', isCorrect: false },
    ],
  },
  {
    id: 'q2',
    kind: 'MULTI',
    options: [
      { id: 'c', isCorrect: true },
      { id: 'd', isCorrect: true },
      { id: 'e', isCorrect: false },
    ],
  },
  {
    id: 'q3',
    kind: 'SINGLE',
    options: [
      { id: 'f', isCorrect: false },
      { id: 'g', isCorrect: true },
    ],
  },
];

describe('academy-domain', () => {
  it('оценка: многовариантный вопрос — только точное совпадение множеств', () => {
    const g = gradeAttempt(Q, [
      { questionId: 'q1', optionIds: ['a'] },
      { questionId: 'q2', optionIds: ['c'] },
      { questionId: 'q3', optionIds: ['g'] },
    ]);
    expect(g.correct).toBe(2);
    expect(g.total).toBe(3);
    expect(formatHundredths(g.scoreHundredths)).toBe('66.67');
    expect(g.graded.find((x) => x.questionId === 'q2')?.isCorrect).toBe(false);
  });
  it('«сдал» только при заданном пороге', () => {
    expect(attemptPassed(6667, null)).toBeNull();
    expect(attemptPassed(6667, 67)).toBe(false);
    expect(attemptPassed(6700, 67)).toBe(true);
  });
  it('форма ответов', () => {
    expect(validateAnswerShape(Q, [{ questionId: 'q1', optionIds: ['a'] }]).length).toBeGreaterThan(
      0,
    );
    expect(
      validateAnswerShape(Q, [
        { questionId: 'q1', optionIds: ['a', 'b'] },
        { questionId: 'q2', optionIds: ['c'] },
        { questionId: 'q3', optionIds: ['zzz'] },
      ]).length,
    ).toBe(2);
    expect(
      validateAnswerShape(Q, [
        { questionId: 'q1', optionIds: ['a'] },
        { questionId: 'q2', optionIds: ['c', 'd'] },
        { questionId: 'q3', optionIds: ['g'] },
      ]),
    ).toEqual([]);
  });
  it('завершение курса', () => {
    const base = {
      itemsTotal: 2,
      itemsDone: 2,
      hasTest: false,
      passingPercent: null,
      attempts: [],
    };
    expect(isCourseComplete(base)).toBe(true);
    expect(isCourseComplete({ ...base, itemsDone: 1 })).toBe(false);
    expect(isCourseComplete({ ...base, hasTest: true })).toBe(false);
    expect(isCourseComplete({ ...base, hasTest: true, attempts: [{ passed: null }] })).toBe(true);
    expect(
      isCourseComplete({
        ...base,
        hasTest: true,
        passingPercent: 70,
        attempts: [{ passed: false }],
      }),
    ).toBe(false);
    expect(
      isCourseComplete({
        ...base,
        hasTest: true,
        passingPercent: 70,
        attempts: [{ passed: false }, { passed: true }],
      }),
    ).toBe(true);
  });
  it('просрочка — факт: срок прошёл и не завершено', () => {
    const now = new Date('2026-12-17T00:00:00Z');
    expect(isOverdue(new Date('2026-12-01T00:00:00Z'), 'IN_PROGRESS', false, now)).toBe(true);
    expect(isOverdue(new Date('2026-12-01T00:00:00Z'), 'COMPLETED', false, now)).toBe(false);
    expect(isOverdue(null, 'NOT_STARTED', false, now)).toBe(false);
  });
  it('тест: валидация описания', () => {
    expect(
      validateTestDraft({
        questions: [
          {
            text: 'x',
            kind: 'SINGLE',
            options: [
              { text: 'a', isCorrect: true },
              { text: 'b', isCorrect: true },
            ],
          },
        ],
      }).length,
    ).toBe(1);
    expect(validateTestDraft({ questions: [] }).length).toBe(1);
  });
});
