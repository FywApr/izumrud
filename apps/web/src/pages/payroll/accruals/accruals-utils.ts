import type {
  PayType,
  PayrollLineBlock,
  PayrollLineStatus,
  PayrollPeriodStatus,
  PayrollStatementDetail,
  PayrollStatementLineView,
} from '@izumrud/shared';
import { toApiError } from '@/shared/api/errors';

export interface PayrollRights {
  canRead: boolean;
  canCalculate: boolean;
  canApprove: boolean;
  canCorrect: boolean;
}

export interface PeriodActionState {
  run: boolean;
  submit: boolean;
  approve: boolean;
  returnToDraft: boolean;
}

/**
 * Какие действия над периодом доступны по статусу и правам (ТЗ 2.3.16, ADR-056). Скрытие кнопок — только удобство,
 * сервер проверяет права повторно.
 */
export function periodActions(
  status: PayrollPeriodStatus,
  rights: PayrollRights,
): PeriodActionState {
  return {
    run: status === 'DRAFT' && rights.canCalculate,
    submit: status === 'DRAFT' && rights.canCalculate,
    approve: status === 'ON_APPROVAL' && rights.canApprove,
    returnToDraft: status === 'ON_APPROVAL' && rights.canApprove,
  };
}

export type ConflictKind = 'CONCURRENT' | 'RESTART' | 'OTHER';

/**
 * Разбор 409 расчёта по машинным кодам (ADR-057, docs/api-conventions.md): PAYROLL_RUN_IN_PROGRESS —
 * одновременный расчёт/переход, PAYROLL_RUN_STALE — нужен перезапуск; прочие коды — сообщение сервера.
 */
export function classifyConflict(error: unknown): ConflictKind | null {
  const e = toApiError(error);
  if (e.status !== 409) return null;
  if (e.code === 'PAYROLL_RUN_IN_PROGRESS') return 'CONCURRENT';
  if (e.code === 'PAYROLL_RUN_STALE') return 'RESTART';
  return 'OTHER';
}

export type SelfActionKind = 'SELF_ACTION' | 'SELF_APPROVAL';

/**
 * 403 разделения обязанностей: действие над собственной ведомостью/выплатой (PAYROLL_SELF_ACTION_FORBIDDEN)
 * или утверждение периода тем, кто его передал (PAYROLL_SELF_APPROVAL_FORBIDDEN).
 */
export function classifySelfAction(error: unknown): SelfActionKind | null {
  const e = toApiError(error);
  if (e.status !== 403) return null;
  if (e.code === 'PAYROLL_SELF_ACTION_FORBIDDEN') return 'SELF_ACTION';
  if (e.code === 'PAYROLL_SELF_APPROVAL_FORBIDDEN') return 'SELF_APPROVAL';
  return null;
}

/** Ключ идемпотентности запроса (повтор того же ключа не создаёт новый запуск/запись). */
export function newRequestKey(): string {
  return globalThis.crypto.randomUUID();
}

export const SETTINGS_FOR_STATUS: Partial<Record<PayrollLineStatus, 'rates' | 'payTerms'>> = {
  RATE_MISSING: 'rates',
  RATE_MODE_UNSUPPORTED: 'rates',
  NO_PAY_TERMS: 'payTerms',
  SALARY_MISSING: 'payTerms',
};

export const settingsHref = (section: 'rates' | 'payTerms') =>
  `/payroll?tab=paySettings&section=${section}`;

/** Блоки по типам оплаты (ТЗ 2.3.11): порядок показа в панели ведомости. */
const LESSON_BLOCKS: PayrollLineBlock[] = [
  'MAIN_GROUPS',
  'INDIVIDUAL',
  'ADDITIONAL',
  'STAGING',
  'SUBSTITUTION_EARNED',
  'SUBSTITUTION_LOST',
  'PRIOR_PERIOD',
];
const KPI_BLOCKS: PayrollLineBlock[] = ['SALARY', 'KPI_BONUS', 'PERCENT_BONUS', 'VOUCHER_BONUS'];
const COMMON_BLOCKS: PayrollLineBlock[] = ['EXTRA_PAY', 'DEDUCTION', 'CORRECTION', 'TAX'];

export function blockOrder(payType: PayType | null): PayrollLineBlock[] {
  if (payType === 'FIXED') return ['SALARY', ...COMMON_BLOCKS];
  if (payType === 'PIECE_KPI') return [...KPI_BLOCKS, ...COMMON_BLOCKS];
  if (payType === 'PERCENT_OF_PAYMENTS') return [...LESSON_BLOCKS, 'SALARY', ...COMMON_BLOCKS];
  return [...LESSON_BLOCKS, ...KPI_BLOCKS, ...COMMON_BLOCKS];
}

/** Долги учеников и блоки по видам занятий относятся только к оплате от поступлений (ТЗ 2.3.11). */
export const showsDebts = (payType: PayType | null) => payType !== 'FIXED';

export interface LineGroup {
  block: PayrollLineBlock;
  lines: PayrollStatementLineView[];
}

/** Группировка строк по блокам в порядке типа оплаты; строки неожиданных блоков не теряются. */
export function groupLines(
  lines: PayrollStatementLineView[],
  payType: PayType | null,
): LineGroup[] {
  const order = blockOrder(payType);
  const known = new Set(order);
  const extra = [...new Set(lines.map((l) => l.block))].filter((b) => !known.has(b));
  return [...order, ...extra]
    .map((block) => ({ block, lines: lines.filter((l) => l.block === block) }))
    .filter((g) => g.lines.length > 0);
}

/** Текущее значение строки для корректировки: последнее «стало» по lineKey, иначе исходная сумма (без арифметики). */
export function currentLineValue(
  detail: PayrollStatementDetail,
  line: PayrollStatementLineView,
): string | null {
  const last = [...detail.corrections].reverse().find((c) => c.lineKey === line.lineKey);
  return last ? last.newValue : line.amount;
}

export const basisString = (basis: Record<string, unknown>, key: string): string | null => {
  const v = basis[key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
};

export const WARNING_STATUSES: PayrollLineStatus[] = [
  'RULE_NOT_APPROVED',
  'METHOD_NOT_APPROVED',
  'NO_DATA',
];

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export function lineStatusTone(status: PayrollLineStatus): StatusTone {
  if (status === 'OK') return 'success';
  if (status === 'CORRECTED') return 'info';
  if (status === 'EXCLUDED') return 'neutral';
  if (WARNING_STATUSES.includes(status)) return 'warning';
  return 'danger';
}

export const PAGE_SIZES = [20, 50, 100];
