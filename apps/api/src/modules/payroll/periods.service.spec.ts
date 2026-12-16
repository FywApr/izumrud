import type { PayrollWarning } from '@izumrud/shared';
import { describe, expect, it } from 'vitest';
import { presentWarnings } from './periods.service.js';

const stale: PayrollWarning = {
  code: 'CORRECTION_STALE',
  severity: 'BLOCKING',
  employeeId: 'e1',
  message: 'Строка «SALARY» изменилась после корректировки: отмените корректировку встречной',
  params: { lineKey: 'SALARY', oldValue: '3000.00', newValue: '6000.00' },
};
/** Предупреждение запуска, сохранённого до структурированных params (суммы в тексте). */
const legacy: PayrollWarning = {
  code: 'CORRECTION_STALE',
  severity: 'BLOCKING',
  employeeId: 'e1',
  message:
    'Строка «SALARY» изменилась после корректировки (было 3000.00, стало 6000.00): отмените корректировку встречной',
};
const info: PayrollWarning = {
  code: 'PRORATION_NOT_APPROVED',
  severity: 'INFO',
  employeeId: 'e2',
  message: 'Неполный месяц работы',
};

describe('presentWarnings (security review M3)', () => {
  it('с payroll.read возвращает предупреждения как есть', () => {
    expect(presentWarnings([stale, legacy, info], true)).toEqual([stale, legacy, info]);
  });

  it('без payroll.read удаляет денежные params и не возвращает суммы в тексте (в т. ч. старых запусков)', () => {
    const out = presentWarnings([stale, legacy, info], false);
    expect(out[0]).toEqual({ ...stale, params: { lineKey: 'SALARY' } });
    expect(out[1]!.message).toContain('SALARY');
    expect(out[1]!.message).not.toMatch(/\d+\.\d{2}/);
    expect(out[1]!.params).toBeUndefined();
    expect(out[2]).toEqual(info);
    expect(JSON.stringify(out)).not.toMatch(/3000|6000/);
  });
});
