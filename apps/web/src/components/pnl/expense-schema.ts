import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BYTES } from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';

/** Схема формы «Добавить расход»: файл-основание обязателен (ТЗ 2.5.16). */
export function createExpenseSchema(m: Messages) {
  const t = m.exp.create;
  return z.object({
    branchId: z.string(),
    categoryId: z.string().min(1, t.categoryRequired),
    period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, t.periodRequired),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, t.dateRequired),
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,12}([.,]\d{1,2})?$/, t.amountInvalid)
      .refine((v) => /[1-9]/.test(v), t.amountInvalid),
    basis: z.string().trim().min(1, t.basisRequired).max(2000, t.basisMax),
    file: z
      .custom<File>((v) => v instanceof File, t.fileRequired)
      .refine((f) => (ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(f.type), t.fileType)
      .refine((f) => f.size <= MAX_UPLOAD_BYTES, t.fileSize),
  });
}

export type ExpenseFormValues = z.infer<ReturnType<typeof createExpenseSchema>>;

export function createReverseSchema(m: Messages) {
  const t = m.exp.reverse;
  return z.object({ reason: z.string().trim().min(1, t.reasonRequired).max(2000, t.reasonMax) });
}
