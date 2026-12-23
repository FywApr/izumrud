import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { ru } from '@/shared/i18n';
import { answerPayload, parseItemIssues } from './checklist-utils';
import { draftVersion } from './checklists-test-helpers';
import {
  createTemplateSchema,
  emptyItem,
  formToDraft,
  moveIndex,
  parseOptions,
  versionToForm,
  type TemplateFormValues,
} from './template-schema';

const schema = createTemplateSchema(ru);

const valid = (): TemplateFormValues => ({
  title: 'Чек-лист',
  description: '',
  sections: [{ title: 'Раздел', items: [{ ...emptyItem(), title: 'Пункт' }] }],
});

describe('конструктор: схема и преобразования', () => {
  it('пустое название пункта и раздела не проходят', () => {
    const v = valid();
    v.sections[0]!.title = ' ';
    v.sections[0]!.items[0]!.title = '';
    const r = schema.safeParse(v);
    expect(r.success).toBe(false);
    const msgs = r.error?.issues.map((i) => i.message);
    expect(msgs).toContain('Введите название раздела');
    expect(msgs).toContain('Введите название пункта');
  });

  it('SELECT: минимум два уникальных варианта', () => {
    const v = valid();
    Object.assign(v.sections[0]!.items[0]!, { answerType: 'SELECT', optionsText: 'Да' });
    expect(schema.safeParse(v).error?.issues[0]?.message).toBe('Нужно минимум два варианта');
    v.sections[0]!.items[0]!.optionsText = 'Да\nДа';
    expect(schema.safeParse(v).error?.issues[0]?.message).toBe('Варианты не должны повторяться');
    v.sections[0]!.items[0]!.optionsText = 'Да\nНет';
    expect(schema.safeParse(v).success).toBe(true);
  });

  it('вес: положительное десятичное; запятая допускается', () => {
    const v = valid();
    v.sections[0]!.items[0]!.weight = '0';
    expect(schema.safeParse(v).success).toBe(false);
    v.sections[0]!.items[0]!.weight = '2,5';
    expect(schema.safeParse(v).success).toBe(true);
    expect(formToDraft(v).sections[0]!.items[0]!.weight).toBe('2.5');
  });

  it('версия → форма → тело сохраняет порядок, варианты и вес', () => {
    const form = versionToForm(draftVersion());
    const body = formToDraft(form);
    expect(body.sections[0]!.items.map((i) => i.title)).toEqual(['Первый пункт', 'Второй пункт']);
    expect(body.sections[0]!.items[0]!.weight).toBe('2.50');
    expect(body.sections[0]!.items[1]!.options).toEqual(['Да', 'Нет']);
    expect(body.sections[0]!.items[0]).not.toHaveProperty('options');
  });

  it('moveIndex не выходит за границы; parseOptions чистит пустые строки', () => {
    expect(moveIndex(0, -1, 3)).toBeNull();
    expect(moveIndex(2, 1, 3)).toBeNull();
    expect(moveIndex(1, 1, 3)).toBe(2);
    expect(parseOptions(' а \n\n б ')).toEqual(['а', 'б']);
  });
});

describe('ответы и ошибки сервера', () => {
  it('answerPayload сохраняет значения и подтверждение подписи, patch перекрывает', () => {
    const current = {
      valueBool: null,
      valueText: 'т',
      valueDate: null,
      valueOption: null,
      comment: 'к',
      verdict: 'PASS' as const,
      answeredBy: null,
      answeredAt: '2026-12-17T00:00:00.000Z',
      signature: {
        kind: 'ACKNOWLEDGEMENT' as const,
        signedBy: null,
        signedAt: null,
        isLegallySignificantESignature: false as const,
        notice: '',
      },
    };
    expect(answerPayload(current, { valueBool: true })).toEqual({
      valueBool: true,
      valueText: 'т',
      valueDate: null,
      valueOption: null,
      comment: 'к',
      verdict: 'PASS',
      signature: 'ACKNOWLEDGEMENT',
    });
    expect(answerPayload(null).signature).toBeNull();
    expect(answerPayload(current, { signature: null }).signature).toBeNull();
  });

  it('parseItemIssues раскладывает details по пунктам', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const err = new ApiError(400, 'VALIDATION_ERROR', 'Ошибка', undefined, [
      { field: `items.${id}`, messages: ['Не заполнен'] },
      { field: 'other', messages: ['Прочее'] },
    ]);
    expect(parseItemIssues(err)).toEqual({
      byItem: { [id]: ['Не заполнен'] },
      general: ['Прочее'],
    });
    expect(parseItemIssues(null)).toEqual({ byItem: {}, general: [] });
    expect(parseItemIssues(new ApiError(409, 'CONFLICT', 'Уже завершено')).general).toEqual([
      'Уже завершено',
    ]);
  });
});
