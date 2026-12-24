import { DISCOUNT_BASIS_TYPES, type DiscountBasisType } from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';

const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Нужна ли причина: для «Другой» и «Особой» (С1). */
export const basisNeedsReason = (type: DiscountBasisType) => type === 'OTHER' || type === 'SPECIAL';

/**
 * Форма основания скидки. Процент вводится вручную, значений по умолчанию нет (Q-E3);
 * ставки и права окончательно проверяет сервер.
 */
export function discountBasisSchema(m: Messages) {
  const e = m.disc.errors;
  return z
    .object({
      type: z.enum(DISCOUNT_BASIS_TYPES, { error: e.type }),
      percent: z.string().trim(),
      validFrom: z.string().regex(DATE, e.validFrom),
      validUntil: z.string(),
      documentId: z.string(),
      reason: z.string().trim().max(500),
      comment: z.string().trim().max(2000),
      changeReason: z.string().trim().max(500),
    })
    .superRefine((v, ctx) => {
      if (v.percent) {
        const n = Number(v.percent);
        if (!PERCENT.test(v.percent) || !(n >= 0.01 && n <= 100))
          ctx.addIssue({ code: 'custom', path: ['percent'], message: e.percent });
      }
      if (v.validUntil && v.validFrom && v.validUntil < v.validFrom)
        ctx.addIssue({ code: 'custom', path: ['validUntil'], message: e.validUntil });
      if (basisNeedsReason(v.type) && !v.reason)
        ctx.addIssue({ code: 'custom', path: ['reason'], message: e.reason });
    });
}

export type DiscountBasisFormValues = z.infer<ReturnType<typeof discountBasisSchema>>;

/** Пустые строки → отсутствие значения (создание). */
export function toCreateBody(v: DiscountBasisFormValues) {
  return {
    type: v.type,
    validFrom: v.validFrom,
    ...(v.percent ? { percent: v.percent } : {}),
    ...(v.validUntil ? { validUntil: v.validUntil } : {}),
    ...(v.type === 'LARGE_FAMILY' && v.documentId ? { documentId: v.documentId } : {}),
    ...(basisNeedsReason(v.type) && v.reason ? { reason: v.reason } : {}),
    ...(v.comment ? { comment: v.comment } : {}),
  };
}

/** Пустые строки → `null` (очистка поля, PATCH). */
export function toPatchBody(v: DiscountBasisFormValues) {
  return {
    percent: v.percent || null,
    validFrom: v.validFrom,
    validUntil: v.validUntil || null,
    documentId: v.type === 'LARGE_FAMILY' ? v.documentId || null : null,
    reason: basisNeedsReason(v.type) ? v.reason || null : null,
    comment: v.comment || null,
    ...(v.changeReason ? { changeReason: v.changeReason } : {}),
  };
}

/** Поля формы, которые может вернуть сервер в `details[].field`. */
export const BASIS_SERVER_FIELDS = [
  'type',
  'percent',
  'validFrom',
  'validUntil',
  'documentId',
  'reason',
  'comment',
  'changeReason',
] as const;
