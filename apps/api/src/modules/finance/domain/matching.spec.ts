import { describe, expect, it } from 'vitest';
import { extractReferences, maskIin, matchOperation } from './matching.js';

const empty = { invoiceChildId: null, childCodeIds: [], childIinIds: [], parentIinLinks: [] };

describe('matchOperation — порядок сопоставления ТЗ 2.2.21', () => {
  it('номер счёта имеет первый приоритет и не требует ИИН', () => {
    const r = matchOperation({ ...empty, invoiceChildId: 'a', childCodeIds: ['b'] });
    expect(r).toMatchObject({ matched: true, childId: 'a', basis: 'INVOICE' });
  });

  it('код ребёнка в назначении', () => {
    expect(matchOperation({ ...empty, childCodeIds: ['b'] })).toMatchObject({
      matched: true,
      basis: 'CHILD_CODE',
    });
  });

  it('ИИН ребёнка — только при единственном совпадении', () => {
    expect(matchOperation({ ...empty, childIinIds: ['c'] })).toMatchObject({ basis: 'CHILD_IIN' });
    expect(matchOperation({ ...empty, childIinIds: ['c', 'd'] }).matched).toBe(false);
  });

  it('ИИН родителя — только при однозначной связи с одним ребёнком', () => {
    expect(
      matchOperation({ ...empty, parentIinLinks: [{ parentId: 'p', childIds: ['x'] }] }),
    ).toMatchObject({ matched: true, basis: 'PARENT_IIN' });
    expect(
      matchOperation({ ...empty, parentIinLinks: [{ parentId: 'p', childIds: ['x', 'y'] }] })
        .matched,
    ).toBe(false);
  });

  it('несколько кодов или ничего — в нераспознанные', () => {
    expect(matchOperation({ ...empty, childCodeIds: ['a', 'b'] }).matched).toBe(false);
    expect(matchOperation(empty).matched).toBe(false);
  });
});

describe('extractReferences', () => {
  it('находит код ребёнка, номер счёта и ИИН; имя не используется', () => {
    const r = extractReferences('Оплата за c-000123 по INV-000045, ИИН 180505300123, Иванов');
    expect(r.childCodes).toEqual(['C-000123']);
    expect(r.invoiceNumbers).toEqual(['INV-000045']);
    expect(r.iins).toEqual(['180505300123']);
  });
});

describe('maskIin', () => {
  it('ИИН не сохраняется в назначении платежа открытым текстом', () => {
    expect(maskIin('Оплата ИИН 180505300123 за декабрь')).toBe('Оплата ИИН [ИИН скрыт] за декабрь');
    expect(maskIin(null)).toBeNull();
  });
});
