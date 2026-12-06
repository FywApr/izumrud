import { describe, expect, it } from 'vitest';
import {
  commonOffsets,
  conditionSlotsLabel,
  needsChildTime,
  resolveChildTimes,
  startOptions,
} from './child-time';

const mon = { id: 'a', dayOfWeek: 1, startMinute: 17 * 60, endMinute: 18 * 60 + 30 };
const wed = { id: 'b', dayOfWeek: 3, startMinute: 17 * 60, endMinute: 18 * 60 + 30 };

describe('child-time', () => {
  it('предлагает 17:00, 17:15, 17:30 для группы 17:00–18:30 и тарифа 60 мин', () => {
    expect(startOptions(mon, 60)).toEqual([1020, 1035, 1050]);
    expect(commonOffsets([mon, wed], 60)).toEqual([0, 15, 30]);
  });

  it('время не нужно, если тариф равен занятию группы', () => {
    expect(needsChildTime([mon], 90)).toBe(false);
    expect(needsChildTime([mon], 60)).toBe(true);
    expect(resolveChildTimes([mon], 90, { offset: 0, overrides: {} })).toEqual([]);
  });

  it('общее время с точечным переопределением дня', () => {
    expect(resolveChildTimes([mon, wed], 60, { offset: 30, overrides: { b: 1020 } })).toEqual([
      { slotId: 'a', childStartMinute: 1050 },
      { slotId: 'b', childStartMinute: 1020 },
    ]);
  });

  it('недопустимое переопределение заменяется началом занятия', () => {
    expect(resolveChildTimes([mon], 60, { offset: 0, overrides: { a: 1060 } })).toEqual([
      { slotId: 'a', childStartMinute: 1020 },
    ]);
  });

  it('подпись услуги показывает время ребёнка', () => {
    expect(
      conditionSlotsLabel([
        {
          slotId: 'a',
          dayOfWeek: 1,
          startMinute: 1020,
          endMinute: 1110,
          childStartMinute: 1050,
          childEndMinute: 1110,
        },
        {
          slotId: 'b',
          dayOfWeek: 3,
          startMinute: 1020,
          endMinute: 1110,
          childStartMinute: null,
          childEndMinute: null,
        },
      ]),
    ).toBe('Пн 17:30–18:30, Ср 17:00–18:30');
  });
});
