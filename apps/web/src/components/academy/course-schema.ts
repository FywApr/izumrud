import type { AcademyCourseDetailView, AcademyQuestionKind } from '@izumrud/shared';
import { z } from 'zod';
import type { CourseUpdateInput, TestInput } from '@/shared/api/academy-api';
import type { Messages } from '@/shared/i18n';

export interface EditorValues {
  title: string;
  description: string;
  materials: { materialId: string; title: string; archived: boolean; version: number | null }[];
  hasTest: boolean;
  test: {
    title: string;
    /** Строка: пусто — порог не задан (тест информационный). Значения по умолчанию нет. */
    passingPercent: string;
    maxAttempts: string;
    questions: {
      text: string;
      kind: AcademyQuestionKind;
      options: { text: string; isCorrect: boolean }[];
    }[];
  };
}

export const emptyQuestion = (): EditorValues['test']['questions'][number] => ({
  text: '',
  kind: 'SINGLE',
  options: [
    { text: '', isCorrect: false },
    { text: '', isCorrect: false },
  ],
});

export const emptyTest = (): EditorValues['test'] => ({
  title: '',
  passingPercent: '',
  maxAttempts: '',
  questions: [emptyQuestion()],
});

export function courseToValues(c: AcademyCourseDetailView): EditorValues {
  return {
    title: c.title,
    description: c.description ?? '',
    materials: c.items.map((i) => ({
      materialId: i.material.id,
      title: i.material.title,
      archived: i.material.archived,
      version: i.material.currentVersion,
    })),
    hasTest: c.test !== null,
    test: c.test
      ? {
          title: c.test.title,
          passingPercent: c.test.passingPercent === null ? '' : String(c.test.passingPercent),
          maxAttempts: c.test.maxAttempts === null ? '' : String(c.test.maxAttempts),
          questions: c.test.questions.map((q) => ({
            text: q.text,
            kind: q.kind,
            options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect === true })),
          })),
        }
      : emptyTest(),
  };
}

const intOrEmpty = (message: string) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 100), message);

export function editorSchema(t: Messages['acad']['editor'], c: Messages['acad']['course']) {
  const question = z
    .object({
      text: z.string().trim().min(1, t.required).max(1000, t.questionTooLong),
      kind: z.enum(['SINGLE', 'MULTI']),
      options: z
        .array(
          z.object({
            text: z.string().trim().min(1, t.required).max(500, t.optionTooLong),
            isCorrect: z.boolean(),
          }),
        )
        .min(2, t.optionsMin)
        .max(10),
    })
    .superRefine((q, ctx) => {
      const correct = q.options.filter((o) => o.isCorrect).length;
      if (q.kind === 'SINGLE' && correct !== 1)
        ctx.addIssue({ code: 'custom', path: ['options'], message: t.correctSingle });
      if (q.kind === 'MULTI' && correct < 1)
        ctx.addIssue({ code: 'custom', path: ['options'], message: t.correctMulti });
    });
  return z
    .object({
      title: z.string().trim().min(1, t.required).max(255),
      description: z.string().trim().max(2000),
      materials: z
        .array(
          z.object({
            materialId: z.string(),
            title: z.string(),
            archived: z.boolean(),
            version: z.number().nullable(),
          }),
        )
        .max(100, c.materialsLimit),
      hasTest: z.boolean(),
      test: z.object({
        title: z.string().trim().max(255, t.testTitleTooLong),
        passingPercent: intOrEmpty(t.passingInvalid),
        maxAttempts: intOrEmpty(t.attemptsInvalid),
        // Вопросы проверяются только при включённом тесте (см. superRefine): у курса без теста форма хранит
        // пустой черновик вопроса, он не должен блокировать сохранение.
        questions: z.array(z.unknown()).max(100),
      }),
    })
    .superRefine((v, ctx) => {
      if (!v.hasTest) return;
      if (!v.test.title)
        ctx.addIssue({ code: 'custom', path: ['test', 'title'], message: t.testNameRequired });
      if (v.test.questions.length === 0)
        ctx.addIssue({ code: 'custom', path: ['test', 'questions'], message: t.questionsRequired });
      v.test.questions.forEach((q, i) => {
        const parsed = question.safeParse(q);
        if (parsed.success) return;
        for (const issue of parsed.error.issues)
          ctx.addIssue({
            code: 'custom',
            path: ['test', 'questions', i, ...issue.path],
            message: issue.message,
          });
      });
    });
}

export function testToInput(v: EditorValues['test']): TestInput {
  return {
    title: v.title.trim(),
    passingPercent: v.passingPercent.trim() === '' ? null : Number(v.passingPercent),
    maxAttempts: v.maxAttempts.trim() === '' ? null : Number(v.maxAttempts),
    questions: v.questions.map((q) => ({
      text: q.text.trim(),
      kind: q.kind,
      options: q.options.map((o) => ({ text: o.text.trim(), isCorrect: o.isCorrect })),
    })),
  };
}

export function valuesToInput(v: EditorValues): CourseUpdateInput {
  return {
    title: v.title.trim(),
    description: v.description.trim() ? v.description.trim() : null,
    materialIds: v.materials.map((m) => m.materialId),
    test: v.hasTest ? testToInput(v.test) : null,
  };
}
