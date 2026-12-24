import { DISCOUNT_RULES, type DiscountInput, type SuggestedDiscount } from '@izumrud/shared';

export type DiscountField = 'percent' | 'validUntil' | 'relativeChildId' | 'reason';

/** Незаполненные или некорректные обязательные поля скидки (без обращения к серверу). */
export function discountMissing(value: DiscountInput): DiscountField[] {
  const rule = DISCOUNT_RULES[value.type];
  const missing: DiscountField[] = [];
  if (rule.requiresPercent && !/^\d{1,3}(\.\d{1,2})?$/.test(value.percent ?? ''))
    missing.push('percent');
  if (rule.requiresValidUntil && !value.validUntil) missing.push('validUntil');
  if (rule.requiresRelative && !value.relativeChildId) missing.push('relativeChildId');
  if (rule.requiresReason && !value.reason?.trim()) missing.push('reason');
  return missing;
}

/** Достаточно ли данных скидки для расчёта. */
export function discountComplete(value: DiscountInput): boolean {
  return discountMissing(value).length === 0;
}

/** Поля формы скидки, по которым сервер возвращает ошибки `discount.*` (С5). */
export type DiscountServerField = DiscountField | 'type' | 'basisId';
export type DiscountServerErrors = Partial<Record<DiscountServerField, string>>;

const SERVER_FIELDS: readonly DiscountServerField[] = [
  'percent',
  'validUntil',
  'relativeChildId',
  'reason',
  'type',
  'basisId',
];

/** Ошибки 400 `VALIDATION_ERROR` по полям `discount.*` → сообщение для конкретного поля формы. */
export function discountServerErrors(error: unknown): DiscountServerErrors {
  const details = (error as { details?: { field: string; messages: string[] }[] } | null)?.details;
  const result: DiscountServerErrors = {};
  for (const issue of details ?? []) {
    const name = issue.field.startsWith('discount.') ? issue.field.slice('discount.'.length) : null;
    const field = SERVER_FIELDS.find((f) => f === name);
    if (field && issue.messages[0]) result[field] = issue.messages.join('. ');
  }
  return result;
}

/** Объединяет ошибки нескольких источников (расчёт, отправка). */
export function mergeDiscountErrors(...sources: DiscountServerErrors[]): DiscountServerErrors {
  return Object.assign({}, ...sources) as DiscountServerErrors;
}

/** Вариант подстановки: одно предложение сервера (для «Семейной» — по одному на брата/сестру). */
export interface SuggestionOption {
  key: string;
  suggestion: SuggestedDiscount;
  relative: { id: string; fullName: string } | null;
}

export function suggestionOptions(suggestions: SuggestedDiscount[]): SuggestionOption[] {
  const result: SuggestionOption[] = [];
  for (const s of suggestions) {
    if (s.source === 'FAMILY_AUTO') {
      const relatives = s.relativeCandidates?.length
        ? s.relativeCandidates
        : s.relativeChild
          ? [s.relativeChild]
          : [];
      if (relatives.length === 0) result.push({ key: 'family', suggestion: s, relative: null });
      for (const r of relatives) result.push({ key: `family:${r.id}`, suggestion: s, relative: r });
    } else {
      result.push({
        key: s.basisId ?? `${s.type}:${s.validUntil ?? ''}`,
        suggestion: s,
        relative: null,
      });
    }
  }
  return result;
}

/** Значения формы скидки из предложения; пустые поля остаются незаполненными (вводит сотрудник). */
export function optionToInput(option: SuggestionOption): DiscountInput {
  const { suggestion: s, relative } = option;
  return {
    type: s.type,
    ...(s.percent ? { percent: String(Number(s.percent)) } : {}),
    ...(s.validUntil ? { validUntil: s.validUntil } : {}),
    ...(relative ? { relativeChildId: relative.id } : {}),
    ...(s.reason ? { reason: s.reason } : {}),
    ...(s.basisId ? { basisId: s.basisId } : {}),
  };
}

export function optionSelected(option: SuggestionOption, value: DiscountInput): boolean {
  const { suggestion: s, relative } = option;
  if (value.type !== s.type) return false;
  if (s.basisId) return value.basisId === s.basisId;
  return relative ? value.relativeChildId === relative.id : !value.basisId;
}
