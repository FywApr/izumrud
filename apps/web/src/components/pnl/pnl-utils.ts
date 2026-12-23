import {
  type PnlDrillMetric,
  type PnlFigureKey,
  type PnlFigureSet,
  type PnlFixationColumns,
  type PnlRow,
  type PnlUnavailable,
} from '@izumrud/shared';
import { toApiError } from '@/shared/api/errors';
import type { Messages } from '@/shared/i18n';
import { stripInternalCodes } from '@/shared/lib/public-text';
import { todayInAlmaty } from '@/shared/lib/files';

export const ALL = '__all__';
export const NETWORK = '__network__';

/** Месяц `YYYY-MM` в зоне сети (Asia/Almaty). */
export function currentMonth(): string {
  return todayInAlmaty().slice(0, 7);
}

export const isMonth = (v: string | null | undefined): v is string =>
  typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export const monthToApi = (m: string): string => `${m}-01`;

/** Ключ повтора: одна отправка формы — один ключ. */
export function newKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Строки отчёта ОПиУ: группа, показатель и метрика перехода к первичным операциям. */
export type StatementKey = PnlFigureKey | 'chargedQuestioned' | 'positiveBalances';
export type StatementGroup = 'income' | 'reference' | 'expenses' | 'result';

export interface StatementLine {
  key: StatementKey;
  group: StatementGroup;
  strong?: boolean;
}

export const STATEMENT_LINES: readonly StatementLine[] = [
  { key: 'charged', group: 'income' },
  { key: 'chargedQuestioned', group: 'income' },
  { key: 'recalculations', group: 'income' },
  { key: 'otherAdjustments', group: 'income' },
  { key: 'incomeAfterCorrections', group: 'income', strong: true },
  { key: 'voucherFunding', group: 'reference' },
  { key: 'discounts', group: 'reference' },
  { key: 'writeOffs', group: 'reference' },
  { key: 'debt', group: 'reference' },
  { key: 'paid', group: 'reference' },
  { key: 'refunds', group: 'reference' },
  { key: 'priorPeriodCorrections', group: 'reference' },
  { key: 'positiveBalances', group: 'reference' },
  { key: 'expensesRegistry', group: 'expenses' },
  { key: 'expensesPayrollManual', group: 'expenses' },
  { key: 'expensesFot', group: 'expenses' },
  { key: 'expensesNetworkWide', group: 'expenses' },
  { key: 'expensesAllocatedNetwork', group: 'expenses' },
  { key: 'expensesTotal', group: 'expenses', strong: true },
  { key: 'financialResult', group: 'result', strong: true },
];

export const STATEMENT_GROUPS: readonly StatementGroup[] = [
  'income',
  'reference',
  'expenses',
  'result',
];

export const DRILL_METRIC: Partial<Record<StatementKey, PnlDrillMetric>> = {
  charged: 'CHARGED',
  voucherFunding: 'VOUCHER_FUNDING',
  discounts: 'DISCOUNTS',
  recalculations: 'RECALCULATIONS',
  otherAdjustments: 'OTHER_ADJUSTMENTS',
  writeOffs: 'WRITE_OFFS',
  debt: 'DEBT',
  paid: 'PAID',
  refunds: 'REFUNDS',
  priorPeriodCorrections: 'PRIOR_PERIOD',
  expensesRegistry: 'EXPENSES_REGISTRY',
  expensesPayrollManual: 'EXPENSES_PAYROLL_MANUAL',
  expensesNetworkWide: 'EXPENSES_NETWORK_WIDE',
  expensesFot: 'FOT',
};

/** Ключи, относящиеся к справочным колонкам (не доход). */
const REFERENCE_KEYS = new Set<string>([
  'voucherFunding',
  'discounts',
  'writeOffs',
  'debt',
  'paid',
  'refunds',
  'priorPeriodCorrections',
]);
const INCOME_KEYS = new Set<string>([
  'charged',
  'chargedQuestioned',
  'recalculations',
  'otherAdjustments',
  'incomeAfterCorrections',
]);
const RESULT_KEYS = new Set<string>(['financialResult']);

export function columnGroup(key: string): StatementGroup {
  if (INCOME_KEYS.has(key)) return 'income';
  if (REFERENCE_KEYS.has(key)) return 'reference';
  if (RESULT_KEYS.has(key)) return 'result';
  return 'expenses';
}

/** Какое поле `unavailable` отвечает за отсутствие значения показателя. */
export function unavailableField(key: string): string[] {
  switch (key) {
    case 'chargedQuestioned':
      return ['chargedQuestioned'];
    case 'paid':
    case 'refunds':
      return ['paidByDirection'];
    case 'expensesFot':
      return ['fot'];
    case 'expensesNetworkWide':
      return ['networkWideExpenses'];
    case 'expensesAllocatedNetwork':
      return ['networkWideAllocation'];
    case 'expensesRegistry':
    case 'expensesPayrollManual':
      return ['expenses'];
    case 'expensesTotal':
    case 'financialResult':
      return ['expenses', 'fot', 'networkWideExpenses'];
    default:
      return [];
  }
}

/** Текст подсказки для недоступной величины. */
export function unavailableTip(list: readonly PnlUnavailable[], key: string, m: Messages): string {
  if (key === 'chargedQuestioned') return m.pnl.unavailableTip;
  const fields = unavailableField(key);
  const hit = list.find((u) => fields.includes(u.field));
  if (!hit) return m.pnl.unavailableDash;
  if (hit.reason === 'NOT_APPROVED') return m.pnl.unavailableTip;
  return stripInternalCodes(hit.message);
}

export type FixationView = keyof PnlFixationColumns;

/** Показатели строки/итога для выбранной колонки зафиксированного месяца. */
export function figuresFor(
  base: PnlFigureSet,
  fixation: PnlFixationColumns | null,
  view: FixationView,
): PnlFigureSet {
  return fixation ? fixation[view] : base;
}

export function rowFigures(row: PnlRow, view: FixationView): PnlFigureSet {
  return row.fixation ? row.fixation[view] : row.figures;
}

export function figureValue(figures: PnlFigureSet, key: string): string | null {
  if (key === 'chargedQuestioned' || key === 'positiveBalances') return null;
  const v = (figures as unknown as Record<string, string | null | undefined>)[key];
  return v ?? null;
}

/** Сообщение об ошибке операции: текст сервера для 4xx, иначе общий. */
export function actionErrorMessage(error: unknown, fallback: string, m: Messages): string {
  const e = toApiError(error);
  if (e.code === 'NETWORK_ERROR') return m.exp.errors.network;
  if (e.status === 403) return m.exp.errors.forbidden;
  if (e.status >= 400 && e.status < 500 && e.status !== 401) {
    const details = (e.details ?? []).flatMap((d) => d.messages ?? []);
    if (details.length > 0) return details.join('; ');
    if (e.message) return e.message;
  }
  return fallback;
}
