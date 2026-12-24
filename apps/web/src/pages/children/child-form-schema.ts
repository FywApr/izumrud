import { CHILD_CREATE_STATUSES, PARENT_RELATION_TYPES } from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { isCompleteRuPhone } from '@/shared/lib/phone-mask';

export const NAME_PATTERN = /^[\p{L}][\p{L}\p{M}\s'’.-]*$/u;
const PHONE_DIGITS = /^\+?[\d\s()-]{10,20}$/;

export function nameField(m: Messages, required: boolean) {
  const base = z.string().trim().max(100);
  return required
    ? base.min(1, m.cp.validation.required).regex(NAME_PATTERN, m.cp.validation.name)
    : base.refine((v) => v === '' || NAME_PATTERN.test(v), m.cp.validation.name);
}

export function birthDateField(m: Messages) {
  return z
    .string()
    .min(1, m.cp.validation.date)
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), m.cp.validation.date)
    .refine((v) => v <= todayInAlmaty(), m.cp.validation.futureDate);
}

export function phoneField(m: Messages, required: boolean) {
  const base = z.string().trim();
  return required
    ? base.min(1, m.cp.validation.required).regex(PHONE_DIGITS, m.cp.validation.phone)
    : base.refine((v) => v === '' || PHONE_DIGITS.test(v), m.cp.validation.phone);
}

/** Телефон нового родителя при создании ребёнка (К1): только +7 и 10 цифр, как на сервере. */
export function ruPhoneField(m: Messages) {
  return z
    .string()
    .trim()
    .min(1, m.cp.validation.required)
    .refine((v) => isCompleteRuPhone(v), m.cp.validation.phoneRu);
}

export function emailField(m: Messages) {
  return z
    .string()
    .trim()
    .refine((v) => v === '' || z.email().safeParse(v).success, m.cp.validation.email);
}

export function parentFieldsSchema(m: Messages) {
  return z.object({
    lastName: nameField(m, true),
    firstName: nameField(m, true),
    middleName: nameField(m, false),
    phone: phoneField(m, true),
    whatsappPhone: phoneField(m, false),
    email: emailField(m),
  });
}

export const relationTypeSchema = z.enum(PARENT_RELATION_TYPES);

export function newParentSchema(m: Messages) {
  return parentFieldsSchema(m).extend({ phone: ruPhoneField(m) });
}

export function createChildSchema(m: Messages) {
  return z
    .object({
      lastName: nameField(m, true),
      firstName: nameField(m, true),
      middleName: nameField(m, false),
      birthDate: birthDateField(m),
      iin: z
        .string()
        .trim()
        .refine((v) => v === '' || /^\d{12}$/.test(v), m.cp.validation.iin),
      status: z.enum(CHILD_CREATE_STATUSES),
      branchId: z.string().min(1, m.cp.validation.required),
      /** К1: родитель обязателен — существующий или новый (варианта «добавить позже» нет). */
      parentMode: z.enum(['existing', 'new']),
      existingParent: z.object({ id: z.string(), label: z.string() }).nullable(),
      parent: z.object({
        lastName: z.string(),
        firstName: z.string(),
        middleName: z.string(),
        phone: z.string(),
        whatsappPhone: z.string(),
        email: z.string(),
      }),
      relationshipType: relationTypeSchema,
      isPrimaryContact: z.boolean(),
      isLegalRepresentative: z.boolean(),
      notes: z.string().max(2000),
      comment: z.string().max(4000),
    })
    .superRefine((value, ctx) => {
      if (value.parentMode === 'existing' && !value.existingParent) {
        ctx.addIssue({
          code: 'custom',
          path: ['existingParent'],
          message: m.cp.create.parentRequired,
        });
      }
      if (value.parentMode === 'new') {
        const result = newParentSchema(m).safeParse(value.parent);
        if (!result.success) {
          for (const issue of result.error.issues) {
            ctx.addIssue({
              code: 'custom',
              path: ['parent', ...issue.path.map(String)],
              message: issue.message,
            });
          }
        }
      }
    });
}

export type CreateChildForm = z.infer<ReturnType<typeof createChildSchema>>;
