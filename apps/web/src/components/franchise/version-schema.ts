import {
  FULFILLMENT_ITEM_KINDS,
  ROYALTY_MODELS,
  type FeatureCode,
  type FulfillmentItemKind,
  type RoyaltyModel,
} from '@izumrud/shared';
import { z } from 'zod';
import type { Messages } from '@/shared/i18n';
import type { VersionCreateInput } from '@/shared/api/franchise-api';
import { normalizeDecimal } from './franchise-utils';

const MONEY_RE = /^\d{1,12}([.,]\d{1,2})?$/;
const PERCENT_RE = /^\d{1,3}([.,]\d{1,4})?$/;

export const needsFixed = (model: RoyaltyModel) =>
  model === 'FIXED' || model === 'FIXED_PLUS_PERCENT';
export const needsPercent = (model: RoyaltyModel) =>
  model === 'PERCENT_OF_PAID_MAIN_REVENUE' || model === 'FIXED_PLUS_PERCENT';

/** Позиция пакета в форме версии (все значения — строки, количество не проходит через float). */
export interface PackageItemFormValue {
  kind: FulfillmentItemKind;
  name: string;
  unit: string;
  quantity: string;
  dueOffsetDays: string;
  responsible: string;
}

export const emptyItem = (): PackageItemFormValue => ({
  kind: 'MATERIAL',
  name: '',
  unit: 'шт.',
  quantity: '',
  dueOffsetDays: '',
  responsible: '',
});

export const MAX_PACKAGE_ITEMS = 200;

export interface VersionFormValues {
  items: PackageItemFormValue[];
  features: string[];
  royaltyModel: RoyaltyModel;
  fixedAmount: string;
  percent: string;
  royaltyStartDate: string;
  paymentTermDays: string;
  comment: string;
}

/** Ставок по умолчанию нет: суммы и проценты вводятся явно и остаются строками. */
export const emptyVersionValues = (): VersionFormValues => ({
  items: [],
  features: [],
  royaltyModel: 'NONE',
  fixedAmount: '',
  percent: '',
  royaltyStartDate: '',
  paymentTermDays: '',
  comment: '',
});

export function createVersionSchema(m: Messages) {
  const e = m.fr.pkg.errors;
  const it = m.frl.items;
  const item = z.object({
    kind: z.enum(FULFILLMENT_ITEM_KINDS),
    name: z.string().trim().min(1, it.required).max(255),
    unit: z.string().trim().min(1, it.required).max(40),
    quantity: z
      .string()
      .trim()
      .refine((v) => /^\d{1,9}([.,]\d{1,3})?$/.test(v) && /[1-9]/.test(v), it.quantityInvalid),
    dueOffsetDays: z
      .string()
      .trim()
      .refine((v) => v === '' || (/^\d{1,4}$/.test(v) && Number(v) <= 3650), it.dueInvalid),
    responsible: z.string().trim().max(255),
  });
  return z
    .object({
      items: z.array(item).max(MAX_PACKAGE_ITEMS, it.max),
      features: z.array(z.string()),
      royaltyModel: z.enum(ROYALTY_MODELS),
      fixedAmount: z.string().trim(),
      percent: z.string().trim(),
      royaltyStartDate: z
        .string()
        .trim()
        .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), e.date),
      paymentTermDays: z
        .string()
        .trim()
        .refine((v) => v === '' || (/^\d{1,3}$/.test(v) && Number(v) <= 365), e.term),
      comment: z.string().trim().max(2000),
    })
    .superRefine((v, ctx) => {
      if (needsFixed(v.royaltyModel)) {
        if (!v.fixedAmount) {
          ctx.addIssue({ code: 'custom', path: ['fixedAmount'], message: e.fixedRequired });
        } else if (!MONEY_RE.test(v.fixedAmount) || !/[1-9]/.test(v.fixedAmount)) {
          ctx.addIssue({ code: 'custom', path: ['fixedAmount'], message: e.money });
        }
      }
      if (needsPercent(v.royaltyModel)) {
        if (!v.percent) {
          ctx.addIssue({ code: 'custom', path: ['percent'], message: e.percentRequired });
        } else if (!PERCENT_RE.test(v.percent) || !/[1-9]/.test(v.percent)) {
          ctx.addIssue({ code: 'custom', path: ['percent'], message: e.percent });
        } else if (Number(normalizeDecimal(v.percent)) > 100) {
          ctx.addIssue({ code: 'custom', path: ['percent'], message: e.percentRange });
        }
      }
    });
}

export function toVersionInput(v: VersionFormValues): VersionCreateInput {
  const input: VersionCreateInput = {
    features: v.features as FeatureCode[],
    royaltyModel: v.royaltyModel,
  };
  if (needsFixed(v.royaltyModel)) input.fixedAmount = normalizeDecimal(v.fixedAmount);
  if (needsPercent(v.royaltyModel)) input.percent = normalizeDecimal(v.percent);
  if (v.royaltyStartDate) input.royaltyStartDate = v.royaltyStartDate;
  if (v.paymentTermDays) input.paymentTermDays = Number(v.paymentTermDays);
  if (v.comment) input.comment = v.comment;
  if (v.items.length > 0)
    input.items = v.items.map((i) => ({
      kind: i.kind,
      name: i.name.trim(),
      unit: i.unit.trim(),
      quantity: normalizeDecimal(i.quantity),
      ...(i.dueOffsetDays.trim() ? { dueOffsetDays: Number(i.dueOffsetDays) } : {}),
      ...(i.responsible.trim() ? { responsible: i.responsible.trim() } : {}),
    }));
  return input;
}
