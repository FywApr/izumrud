import type { PayrollLineBlock, PayslipLine } from '@izumrud/shared';

export type PayslipSectionKey = 'accruals' | 'bonuses' | 'deductions' | 'taxes' | 'corrections';

/**
 * Разделы расчётного листа (ТЗ 2.3.17): начисления, бонусы, удержания, налоги, корректировки. Строки
 * распределяются по блоку расчёта; суммы показываются как пришли с сервера (итоги разделов не считаются).
 */
const SECTION_OF: Record<PayrollLineBlock, PayslipSectionKey> = {
  SALARY: 'accruals',
  MAIN_GROUPS: 'accruals',
  INDIVIDUAL: 'accruals',
  ADDITIONAL: 'accruals',
  STAGING: 'accruals',
  SUBSTITUTION_EARNED: 'accruals',
  SUBSTITUTION_LOST: 'accruals',
  PRIOR_PERIOD: 'accruals',
  KPI_BONUS: 'bonuses',
  PERCENT_BONUS: 'bonuses',
  VOUCHER_BONUS: 'bonuses',
  EXTRA_PAY: 'bonuses',
  DEDUCTION: 'deductions',
  TAX: 'taxes',
  CORRECTION: 'corrections',
};

export const PAYSLIP_SECTIONS: PayslipSectionKey[] = [
  'accruals',
  'bonuses',
  'deductions',
  'taxes',
  'corrections',
];

export function sectionOf(block: PayrollLineBlock): PayslipSectionKey {
  return SECTION_OF[block] ?? 'accruals';
}

export function groupPayslipLines(lines: PayslipLine[]) {
  return PAYSLIP_SECTIONS.map((key) => ({
    key,
    lines: lines.filter((l) => sectionOf(l.block) === key),
  }));
}
