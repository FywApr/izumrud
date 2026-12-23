import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import { isZeroMoney, normalizeAmount } from './royalty-utils';

const MONEY = /^\d{1,12}(\.\d{1,2})?$/;
const SIGNED_MONEY = /^-?\d{1,12}(\.\d{1,2})?$/;

export function paymentSchema(m: Messages, today: string) {
  const v = m.roy.validation;
  return z.object({
    amount: z
      .string()
      .refine((a) => normalizeAmount(a) !== '', v.amountRequired)
      .refine((a) => normalizeAmount(a) === '' || MONEY.test(normalizeAmount(a)), v.amountFormat)
      .refine(
        (a) => !MONEY.test(normalizeAmount(a)) || !isZeroMoney(normalizeAmount(a)),
        v.amountPositive,
      ),
    paidOn: z
      .string()
      .min(1, v.dateRequired)
      .regex(/^\d{4}-\d{2}-\d{2}$/, v.dateRequired)
      .refine((d) => d <= today, v.dateFuture),
    method: z.string().trim().max(60, v.methodMax),
    comment: z.string().trim().max(1000, v.commentMax),
  });
}
export type PaymentValues = z.infer<ReturnType<typeof paymentSchema>>;

export function reverseSchema(m: Messages) {
  const v = m.roy.validation;
  return z.object({
    reason: z.string().trim().min(3, v.reasonRequired).max(1000, v.reasonMax),
  });
}

export function adjustSchema(m: Messages) {
  const v = m.roy.validation;
  return z.object({
    amount: z
      .string()
      .refine((a) => normalizeAmount(a) !== '', v.amountRequired)
      .refine(
        (a) => normalizeAmount(a) === '' || SIGNED_MONEY.test(normalizeAmount(a)),
        v.amountFormat,
      )
      .refine(
        (a) => !SIGNED_MONEY.test(normalizeAmount(a)) || !isZeroMoney(normalizeAmount(a)),
        v.amountNonZero,
      ),
    reason: z.string().trim().min(3, v.reasonRequired).max(1000, v.reasonMax),
  });
}
export type AdjustValues = z.infer<ReturnType<typeof adjustSchema>>;
export type ReverseValues = z.infer<ReturnType<typeof reverseSchema>>;
export type CalcValues = z.infer<ReturnType<typeof calcSchema>>;

export function calcSchema(m: Messages) {
  const c = m.roy.calc;
  return z.object({
    organizationId: z.string().min(1, c.orgRequired),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, c.monthInvalid),
  });
}
