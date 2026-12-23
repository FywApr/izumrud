import {
  ACADEMY_LIMITS,
  type AcademyAssignmentStatus,
  type AcademyQuestionKind,
} from '@izumrud/shared';

export interface GradingQuestion {
  id: string;
  kind: AcademyQuestionKind;
  options: { id: string; isCorrect: boolean }[];
}
export interface AttemptAnswerInput {
  questionId: string;
  optionIds: string[];
}
export interface GradedAnswer extends AttemptAnswerInput {
  isCorrect: boolean;
}

/** Ошибки формы ответов: все вопросы отвечены один раз, варианты принадлежат вопросу, SINGLE — ровно один. */
export function validateAnswerShape(
  questions: readonly GradingQuestion[],
  answers: readonly AttemptAnswerInput[],
): string[] {
  const errors: string[] = [];
  const byId = new Map(questions.map((q) => [q.id, q]));
  const seen = new Set<string>();
  for (const a of answers) {
    const q = byId.get(a.questionId);
    if (!q) {
      errors.push(`Неизвестный вопрос ${a.questionId}`);
      continue;
    }
    if (seen.has(q.id)) errors.push(`Вопрос ${q.id} указан дважды`);
    seen.add(q.id);
    const ids = new Set(a.optionIds);
    if (ids.size !== a.optionIds.length) errors.push(`Повтор вариантов в ответе на вопрос ${q.id}`);
    const known = new Set(q.options.map((o) => o.id));
    if (a.optionIds.some((id) => !known.has(id)))
      errors.push(`Вариант не относится к вопросу ${q.id}`);
    if (ids.size === 0) errors.push(`Выберите вариант в вопросе ${q.id}`);
    if (q.kind === 'SINGLE' && ids.size > 1) errors.push(`В вопросе ${q.id} допустим один вариант`);
  }
  for (const q of questions) if (!seen.has(q.id)) errors.push(`Нет ответа на вопрос ${q.id}`);
  return errors;
}

/**
 * Оценка: каждый вопрос весит одинаково; вопрос засчитывается, если выбранное множество вариантов в точности
 * совпадает с множеством правильных (Q-AC-04). Процент — сотые доли, целочисленное округление.
 */
export function gradeAttempt(
  questions: readonly GradingQuestion[],
  answers: readonly AttemptAnswerInput[],
): { graded: GradedAnswer[]; correct: number; total: number; scoreHundredths: number } {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const graded: GradedAnswer[] = [];
  let correct = 0;
  for (const q of questions) {
    const a = byId.get(q.id);
    const chosen = new Set(a?.optionIds ?? []);
    const right = new Set(q.options.filter((o) => o.isCorrect).map((o) => o.id));
    const ok = chosen.size === right.size && [...chosen].every((id) => right.has(id));
    if (ok) correct += 1;
    graded.push({ questionId: q.id, optionIds: a?.optionIds ?? [], isCorrect: ok });
  }
  const total = questions.length;
  const scoreHundredths = total === 0 ? 0 : Math.round((correct * 10000) / total);
  return { graded, correct, total, scoreHundredths };
}

export function formatHundredths(value: number): string {
  return (value / 100).toFixed(2);
}

/** «Сдал» — только при заданном пороге; без порога результат информационный (null). */
export function attemptPassed(
  scoreHundredths: number,
  passingPercent: number | null,
): boolean | null {
  if (passingPercent === null) return null;
  return scoreHundredths >= passingPercent * 100;
}

export interface CompletionInput {
  itemsTotal: number;
  itemsDone: number;
  hasTest: boolean;
  passingPercent: number | null;
  attempts: readonly { passed: boolean | null }[];
}

/** Курс завершён: изучены все материалы; тест — пройден (при пороге: сдан), без порога — хотя бы одна попытка (Q-AC-03). */
export function isCourseComplete(i: CompletionInput): boolean {
  if (i.itemsDone < i.itemsTotal) return false;
  if (!i.hasTest) return true;
  if (i.attempts.length === 0) return false;
  if (i.passingPercent === null) return true;
  return i.attempts.some((a) => a.passed === true);
}

export function isOverdue(
  dueAt: Date | null,
  status: AcademyAssignmentStatus,
  cancelled: boolean,
  now: Date,
): boolean {
  return !cancelled && status !== 'COMPLETED' && dueAt !== null && dueAt.getTime() < now.getTime();
}

export interface TestDraft {
  questions: {
    text: string;
    kind: AcademyQuestionKind;
    options: { text: string; isCorrect: boolean }[];
  }[];
  passingPercent?: number | null;
  maxAttempts?: number | null;
}

export function validateTestDraft(test: TestDraft): string[] {
  const errors: string[] = [];
  if (test.questions.length === 0) errors.push('В тесте нет вопросов');
  if (test.questions.length > ACADEMY_LIMITS.questionsPerTest)
    errors.push(`Не более ${ACADEMY_LIMITS.questionsPerTest} вопросов`);
  test.questions.forEach((q, i) => {
    const n = i + 1;
    if (q.options.length < 2) errors.push(`Вопрос ${n}: нужно не менее двух вариантов`);
    if (q.options.length > ACADEMY_LIMITS.optionsPerQuestion)
      errors.push(`Вопрос ${n}: не более ${ACADEMY_LIMITS.optionsPerQuestion} вариантов`);
    const correct = q.options.filter((o) => o.isCorrect).length;
    if (q.kind === 'SINGLE' && correct !== 1)
      errors.push(`Вопрос ${n}: нужен ровно один правильный вариант`);
    if (q.kind === 'MULTI' && correct < 1)
      errors.push(`Вопрос ${n}: нужен хотя бы один правильный вариант`);
  });
  return errors;
}
