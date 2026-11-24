import { DISCOUNT_RULES, type DiscountInput } from '@izumrud/shared';

/** Достаточно ли данных скидки для расчёта (без обращения к серверу). */
export function discountComplete(value: DiscountInput): boolean {
  const rule = DISCOUNT_RULES[value.type];
  if (rule.requiresPercent && !/^\d{1,3}(\.\d{1,2})?$/.test(value.percent ?? '')) return false;
  if (rule.requiresValidUntil && !value.validUntil) return false;
  if (rule.requiresRelative && !value.relativeChildId) return false;
  if (rule.requiresReason && !value.reason?.trim()) return false;
  return true;
}
