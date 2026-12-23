import {
  CHECKLIST_ANSWER_TYPE_LABELS,
  CHECKLIST_LIMITS,
  type AuditRatingView,
  type ChecklistAnswerType,
  type ChecklistPurpose,
  type ChecklistSectionInput,
  type ChecklistVerdict,
  type SignatureKind,
  type ValidationIssue,
} from '@izumrud/shared';

/** Чистые правила конструктора и прохождения (ТЗ 2.5.8). Без обращений к БД — покрываются unit-тестами. */

export function validateStructure(
  sections: readonly ChecklistSectionInput[],
  requireContent = true,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, messages: [message] });
  if (requireContent && sections.length === 0) add('sections', 'Нужен хотя бы один раздел');
  if (sections.length > CHECKLIST_LIMITS.sections)
    add('sections', `Не более ${CHECKLIST_LIMITS.sections} разделов`);
  let total = 0;
  sections.forEach((section, si) => {
    const sf = `sections[${si}]`;
    if (!section.title.trim()) add(`${sf}.title`, 'Название раздела обязательно');
    if (requireContent && section.items.length === 0)
      add(`${sf}.items`, 'В разделе нужен хотя бы один пункт');
    if (section.items.length > CHECKLIST_LIMITS.itemsPerSection)
      add(`${sf}.items`, `Не более ${CHECKLIST_LIMITS.itemsPerSection} пунктов в разделе`);
    total += section.items.length;
    section.items.forEach((item, ii) => {
      const f = `${sf}.items[${ii}]`;
      if (!item.title.trim()) add(`${f}.title`, 'Название пункта обязательно');
      const options = item.options ?? [];
      if (item.answerType === 'SELECT') {
        const clean = options.map((o) => o.trim());
        if (clean.length < 2)
          add(`${f}.options`, 'Для выбора из списка нужно минимум два варианта');
        if (clean.length > CHECKLIST_LIMITS.selectOptions)
          add(`${f}.options`, `Не более ${CHECKLIST_LIMITS.selectOptions} вариантов`);
        if (clean.some((o) => o.length === 0 || o.length > 255))
          add(`${f}.options`, 'Вариант: от 1 до 255 символов');
        if (new Set(clean).size !== clean.length)
          add(`${f}.options`, 'Варианты не должны повторяться');
      } else if (options.length > 0) {
        add(`${f}.options`, 'Варианты допустимы только для выбора из списка');
      }
      if (item.weight !== undefined && item.weight !== null) {
        if (!/^\d{1,4}(\.\d{1,2})?$/.test(item.weight) || Number(item.weight) <= 0)
          add(`${f}.weight`, 'Вес — положительное число до двух знаков после запятой');
      }
    });
  });
  if (total > CHECKLIST_LIMITS.itemsTotal)
    add('sections', `Не более ${CHECKLIST_LIMITS.itemsTotal} пунктов в чек-листе`);
  return issues;
}

export interface AnswerInput {
  valueBool?: boolean | null;
  valueText?: string | null;
  valueDate?: string | null;
  valueOption?: string | null;
  comment?: string | null;
  verdict?: ChecklistVerdict | null;
  /** SIGNATURE: ACKNOWLEDGEMENT — отметка «подтверждаю»; null — снять отметку. */
  signature?: 'ACKNOWLEDGEMENT' | null;
}

export interface ItemRef {
  answerType: ChecklistAnswerType;
  options: string[];
}

/** Поля значения, допустимые для типа пункта (`comment` и `verdict` допустимы везде, verdict — только в аудитах). */
const VALUE_FIELD: Record<ChecklistAnswerType, keyof AnswerInput | null> = {
  CHECKBOX: 'valueBool',
  TEXT: 'valueText',
  DATE: 'valueDate',
  SELECT: 'valueOption',
  COMMENT: 'comment',
  PHOTO: null,
  SIGNATURE: 'signature',
};
const VALUE_FIELDS: (keyof AnswerInput)[] = [
  'valueBool',
  'valueText',
  'valueDate',
  'valueOption',
  'signature',
];

function hasValue<T>(v: T | null | undefined): v is T {
  return v !== null && v !== undefined;
}

export function validateAnswer(
  item: ItemRef,
  input: AnswerInput,
  purpose: ChecklistPurpose,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, messages: [message] });
  const allowed = VALUE_FIELD[item.answerType];
  for (const field of VALUE_FIELDS) {
    if (field !== allowed && input[field] !== undefined && input[field] !== null)
      add(
        field,
        `Поле не применимо к пункту типа «${CHECKLIST_ANSWER_TYPE_LABELS[item.answerType]}»`,
      );
  }
  if (input.verdict && purpose !== 'AUDIT')
    add('verdict', 'Результат пункта задаётся только в аудите');
  if (hasValue(input.valueText) && input.valueText.length > CHECKLIST_LIMITS.textLength)
    add('valueText', `Не более ${CHECKLIST_LIMITS.textLength} символов`);
  if (hasValue(input.comment) && input.comment.length > CHECKLIST_LIMITS.textLength)
    add('comment', `Не более ${CHECKLIST_LIMITS.textLength} символов`);
  if (item.answerType === 'SELECT' && hasValue(input.valueOption)) {
    if (!item.options.includes(input.valueOption))
      add('valueOption', 'Значение не входит в список вариантов пункта');
  }
  if (item.answerType === 'DATE' && hasValue(input.valueDate)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.valueDate) || Number.isNaN(Date.parse(input.valueDate)))
      add('valueDate', 'Дата в формате ГГГГ-ММ-ДД');
    else if (
      new Date(`${input.valueDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== input.valueDate
    )
      add('valueDate', 'Несуществующая дата');
  }
  return issues;
}

export interface StoredAnswerFacts {
  valueBool: boolean | null;
  valueText: string | null;
  valueDate: Date | null;
  valueOption: string | null;
  comment: string | null;
  verdict: ChecklistVerdict | null;
  signatureKind: SignatureKind | null;
  /** Файлы пункта по видам. */
  photos: number;
  signatureFiles: number;
}

/**
 * Пункт «заполнен»: CHECKBOX — отмечен; TEXT/COMMENT — непустой; DATE/SELECT — задано; PHOTO — есть хотя бы одно
 * фото; SIGNATURE — есть подпись-подтверждение (изображение — файл должен существовать). В аудите пункт также
 * считается заполненным, если выставлен результат (PASS/FAIL/NOT_APPLICABLE).
 */
export function isAnswered(
  type: ChecklistAnswerType,
  a: StoredAnswerFacts | undefined,
  purpose: ChecklistPurpose,
): boolean {
  if (!a) return false;
  if (purpose === 'AUDIT' && a.verdict) return true;
  switch (type) {
    case 'CHECKBOX':
      return a.valueBool === true;
    case 'TEXT':
      return (a.valueText ?? '').trim().length > 0;
    case 'COMMENT':
      return (a.comment ?? '').trim().length > 0;
    case 'DATE':
      return a.valueDate !== null;
    case 'SELECT':
      return a.valueOption !== null;
    case 'PHOTO':
      return a.photos > 0;
    case 'SIGNATURE':
      return a.signatureKind === 'ACKNOWLEDGEMENT'
        ? true
        : a.signatureKind === 'DRAWN_IMAGE' && a.signatureFiles > 0;
  }
}

/**
 * Рейтинг не вычисляется: формулы ТЗ не задаёт (Q-FR-11, Q-FR-04-методика). Если у пунктов заданы веса,
 * а методика не утверждена, возвращается METHODOLOGY_PENDING; иначе NOT_DEFINED. Числа нет никогда.
 */
export function ratingPlaceholder(weightsConfigured: boolean): AuditRatingView {
  return weightsConfigured
    ? {
        value: null,
        status: 'METHODOLOGY_PENDING',
        reason: 'Веса заданы, но методика расчёта рейтинга не утверждена',
      }
    : {
        value: null,
        status: 'NOT_DEFINED',
        reason: 'Формула аудит-рейтинга в ТЗ не определена; показаны только факты',
      };
}
