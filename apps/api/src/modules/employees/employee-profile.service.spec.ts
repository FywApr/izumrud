import { describe, expect, it } from 'vitest';
import { validateWeeklyPattern } from './employee-profile.service.js';

describe('validateWeeklyPattern', () => {
  it('допускает корректный шаблон и пустые дни', () => {
    expect(
      validateWeeklyPattern([
        {
          dayOfWeek: 1,
          intervals: [
            { from: '09:00', to: '13:00' },
            { from: '14:00', to: '18:00' },
          ],
        },
        { dayOfWeek: 2, intervals: [] },
      ]),
    ).toBeNull();
  });
  it('отклоняет повтор дня, перевёрнутый и пересекающийся интервалы', () => {
    expect(
      validateWeeklyPattern([
        { dayOfWeek: 1, intervals: [] },
        { dayOfWeek: 1, intervals: [] },
      ]),
    ).toMatch(/дважды/);
    expect(
      validateWeeklyPattern([{ dayOfWeek: 1, intervals: [{ from: '18:00', to: '09:00' }] }]),
    ).toMatch(/раньше/);
    expect(
      validateWeeklyPattern([
        {
          dayOfWeek: 3,
          intervals: [
            { from: '09:00', to: '13:00' },
            { from: '12:59', to: '15:00' },
          ],
        },
      ]),
    ).toMatch(/пересека/);
  });
  it('смежные интервалы не пересекаются', () => {
    expect(
      validateWeeklyPattern([
        {
          dayOfWeek: 3,
          intervals: [
            { from: '09:00', to: '13:00' },
            { from: '13:00', to: '15:00' },
          ],
        },
      ]),
    ).toBeNull();
  });
});
