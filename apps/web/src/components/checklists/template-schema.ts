import {
  CHECKLIST_ANSWER_TYPES,
  CHECKLIST_LIMITS,
  type ChecklistAnswerType,
  type ChecklistSectionInput,
  type ChecklistVersionView,
} from '@izumrud/shared';
import { z } from 'zod';
import type { DraftInput } from '@/shared/api/checklists-api';
import type { Messages } from '@/shared/i18n';

/** Пункт в форме конструктора: варианты выбора — по одному в строке, вес — строкой (без float). */
export interface ItemFormValue {
  title: string;
  description: string;
  answerType: ChecklistAnswerType;
  required: boolean;
  optionsText: string;
  weight: string;
}

export interface SectionFormValue {
  title: string;
  items: ItemFormValue[];
}

export interface TemplateFormValues {
  title: string;
  description: string;
  sections: SectionFormValue[];
}

export const emptyItem = (): ItemFormValue => ({
  title: '',
  description: '',
  answerType: 'CHECKBOX',
  required: false,
  optionsText: '',
  weight: '',
});

export const emptySection = (): SectionFormValue => ({ title: '', items: [emptyItem()] });

export function parseOptions(text: string): string[] {
  return text
    .split('\n')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

const WEIGHT_RE = /^\d{1,4}([.,]\d{1,2})?$/;

export function createTemplateSchema(m: Messages) {
  const e = m.cl.editor.errors;
  const item = z
    .object({
      title: z.string().trim().min(1, e.itemTitle).max(500, e.tooLong),
      description: z.string().trim().max(CHECKLIST_LIMITS.textLength, e.tooLong),
      answerType: z.enum(CHECKLIST_ANSWER_TYPES),
      required: z.boolean(),
      optionsText: z.string(),
      weight: z
        .string()
        .trim()
        .refine(
          (v) => v === '' || (WEIGHT_RE.test(v) && Number(v.replace(',', '.')) > 0),
          e.weight,
        ),
    })
    .superRefine((v, ctx) => {
      if (v.answerType !== 'SELECT') return;
      const options = parseOptions(v.optionsText);
      const bad = (message: string) =>
        ctx.addIssue({ code: 'custom', path: ['optionsText'], message });
      if (options.length < 2) bad(e.optionsMin);
      else if (options.length > CHECKLIST_LIMITS.selectOptions) bad(e.optionsMax);
      else if (options.some((o) => o.length > 255)) bad(e.optionLength);
      else if (new Set(options).size !== options.length) bad(e.optionsUnique);
    });
  const section = z.object({
    title: z.string().trim().min(1, e.sectionTitle).max(255, e.tooLong),
    items: z.array(item).max(CHECKLIST_LIMITS.itemsPerSection, e.itemsPerSection),
  });
  return z.object({
    title: z.string().trim().min(1, e.title).max(255, e.tooLong),
    description: z.string().trim().max(4000, e.tooLong),
    sections: z.array(section).max(CHECKLIST_LIMITS.sections, e.sectionsMax),
  });
}

/** Форма → тело запроса: порядок = порядок массивов; варианты — только у SELECT. */
export function formToSections(values: TemplateFormValues): ChecklistSectionInput[] {
  return values.sections.map((s) => ({
    title: s.title.trim(),
    items: s.items.map((i) => ({
      title: i.title.trim(),
      description: i.description.trim() || null,
      answerType: i.answerType,
      required: i.required,
      ...(i.answerType === 'SELECT' ? { options: parseOptions(i.optionsText) } : {}),
      weight: i.weight.trim() ? i.weight.trim().replace(',', '.') : null,
    })),
  }));
}

export function formToDraft(values: TemplateFormValues): DraftInput {
  return {
    title: values.title.trim(),
    description: values.description.trim() || null,
    sections: formToSections(values),
  };
}

/** Структура версии → значения формы (вес сохраняется, чтобы полная замена черновика его не потеряла). */
export function versionToForm(v: ChecklistVersionView): TemplateFormValues {
  return {
    title: v.title,
    description: v.description ?? '',
    sections: v.sections.map((s) => ({
      title: s.title,
      items: s.items.map((i) => ({
        title: i.title,
        description: i.description ?? '',
        answerType: i.answerType,
        required: i.required,
        optionsText: i.options.join('\n'),
        weight: i.weight ?? '',
      })),
    })),
  };
}

/** Структура версии → тело запроса без правок (для «Редактировать»: новая версия на основе опубликованной). */
export function versionToDraft(v: ChecklistVersionView): DraftInput {
  return formToDraft(versionToForm(v));
}

/** Перестановка элемента массива на соседнюю позицию (кнопки «Выше»/«Ниже»). */
export function moveIndex(index: number, delta: -1 | 1, length: number): number | null {
  const to = index + delta;
  return to < 0 || to >= length ? null : to;
}
