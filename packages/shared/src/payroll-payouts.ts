/**
 * Выплаты, расчётный лист и выгрузки (ТЗ 2.3.12, 2.3.16, 2.3.17; фаза B9).
 * Деньги — строки с двумя знаками (Decimal на сервере).
 */
import type { PayType } from './payroll.js';
import type { LessonKind } from './schedule.js';
import type { PayrollLineBlock, PayrollLineStatus, PayrollPeriodStatus } from './payroll-calc.js';

/**
 * Статус выплаты по ведомости — производный от операций `payroll_payouts` (ТЗ 2.3.16):
 * TO_PAY — «К выплате» (нет действующих выплат); IN_PROGRESS — «В обработке» (выплачено частично);
 * PAID — «Выплачено» (действующие операции покрывают «К выплате»); NOT_REQUIRED — «К выплате» ≤ 0.
 */
export const PAYOUT_STATUSES = ['TO_PAY', 'IN_PROGRESS', 'PAID', 'NOT_REQUIRED'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];
export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  TO_PAY: 'К выплате',
  IN_PROGRESS: 'В обработке',
  PAID: 'Выплачено',
  NOT_REQUIRED: 'Выплата не требуется',
};

export const PAYOUT_KINDS = ['PAYOUT', 'REVERSAL'] as const;
export type PayoutKind = (typeof PAYOUT_KINDS)[number];

/** Сводка выплат по ведомости. */
export interface PayoutSummary {
  status: PayoutStatus;
  /** Фактически выплачено (действующие операции). */
  paid: string;
  /** Остаток к выплате: max(К выплате − выплачено, 0). */
  remaining: string;
}

export interface PayrollPayoutView {
  id: string;
  statementId: string;
  kind: PayoutKind;
  /** Со знаком: выплата > 0, отмена < 0. */
  amount: string;
  paidOn: string;
  method: string;
  reference: string | null;
  /** Для отмены — причина; для выплаты — null. */
  reason: string | null;
  /** Отменяемая выплата (только у kind = REVERSAL). */
  reversesId: string | null;
  /** Выплата отменена (есть запись REVERSAL). */
  reversed: boolean;
  authorId: string;
  authorName: string | null;
  createdAt: string;
}

export interface PayrollStatementPayouts {
  statementId: string;
  net: string;
  summary: PayoutSummary;
  items: PayrollPayoutView[];
}

export interface PayrollPayoutRegisterItem extends PayrollPayoutView {
  employeeId: string;
  employeeName: string;
  personnelNumber: string;
  month: string;
}

export interface PayrollPayoutResult {
  payout: PayrollPayoutView;
  statement: PayrollStatementPayouts;
  periodStatus: PayrollPeriodStatus;
  /** Запрос повторён с тем же requestKey: новая операция не создана. */
  reused: boolean;
}

/** События расчётного листа (история согласования); причины возврата — внутренние, не отдаются. */
export interface PayslipHistoryEntry {
  action: string;
  toStatus: PayrollPeriodStatus | null;
  authorName: string | null;
  at: string;
}

export interface PayslipLine {
  block: PayrollLineBlock;
  label: string;
  amount: string | null;
  quantity: string | null;
  ratePercent: string | null;
  status: PayrollLineStatus;
  /** Безопасные входы расчёта (без идентификаторов чужих объектов). */
  basis: Record<string, string | number | null>;
}

/** Агрегат по ребёнку для тренера (расшифровка 2.3.10 разрешена тренеру). */
export interface PayslipChildRow {
  childName: string;
  /** Поступившая оплата, отнесённая к тренеру (нарастающим итогом на cutoff). */
  attributedAmount: string;
  /** Начислено этим расчётом по оплатам ребёнка. */
  earnedAmount: string;
}

/** Проведённые занятия тренера за месяц по виду и группе (справочно, ТЗ 2.3.17). */
export interface PayslipLessonRow {
  kind: LessonKind;
  groupName: string | null;
  count: number;
}

/** Замена в расчётном листе: роль сотрудника, дата занятия, сумма строки и её статус. */
export interface PayslipSubstitutionRow {
  role: 'SUBSTITUTE' | 'REPLACED';
  lessonDate: string | null;
  amount: string | null;
  status: PayrollLineStatus;
}

/** Дополнительный блок тренера (ТЗ 2.3.17: типы занятий, замены, недополученное по долгам). */
export interface PayslipCoachSection {
  /** Начисление, если бы все дети оплатили. */
  expectedIfAllPaid: string;
  /** Фактически поступившие оплаты (база). */
  actualBasis: string;
  /** Недополученное по долгам = expectedIfAllPaid − начислено по оплатам (поле «Разница» ведомости). */
  debtShortfall: string;
  lessons: PayslipLessonRow[];
  substitutions: PayslipSubstitutionRow[];
  children: PayslipChildRow[];
}

/** Выплата в расчётном листе: без внутренних идентификаторов и ссылок банка. */
export interface PayslipPayout {
  kind: PayoutKind;
  amount: string;
  paidOn: string;
  method: string;
  reversed: boolean;
}

export interface PayslipComment {
  text: string;
  authorName: string | null;
  createdAt: string;
}

export interface PayslipListItem {
  id: string;
  month: string;
  payType: PayType | null;
  accrued: string;
  taxes: string;
  net: string;
  paid: string;
  remaining: string;
  payoutStatus: PayoutStatus;
  periodStatus: PayrollPeriodStatus;
}

/** Ответ GET /payroll/me/payslips. */
export interface PayslipListResponse {
  /** Учётная запись связана с карточкой сотрудника (employees.user_id) в доступной организации. */
  linked: boolean;
  items: PayslipListItem[];
}

export interface PayslipDetail extends PayslipListItem {
  /**
   * Бонусы и доплаты: Σ строк KPI_BONUS, PERCENT_BONUS, VOUCHER_BONUS, EXTRA_PAY (строки без суммы — 0).
   */
  bonuses: string;
  /** Удержания: Σ строк DEDUCTION по модулю (положительное число; налоги — отдельно в `taxes`). */
  deductions: string;
  employeeName: string;
  personnelNumber: string;
  positionName: string | null;
  departmentName: string | null;
  lines: PayslipLine[];
  /** Только для тренеров (карточка тренера связана с сотрудником или тип оплаты — % от оплат). */
  coach: PayslipCoachSection | null;
  comments: PayslipComment[];
  history: PayslipHistoryEntry[];
  payouts: PayslipPayout[];
}

export const PAYROLL_EXPORT_KINDS = ['statements', 'payouts'] as const;
export type PayrollExportKind = (typeof PAYROLL_EXPORT_KINDS)[number];

export const PAYROLL_PAYOUT_AUDIT_ACTIONS = {
  PAYOUT_REGISTERED: 'payroll.payout_registered',
  PAYOUT_REVERSED: 'payroll.payout_reversed',
  EXPORTED: 'payroll.exported',
  PAYSLIP_PDF: 'payroll.payslip_pdf',
} as const;
