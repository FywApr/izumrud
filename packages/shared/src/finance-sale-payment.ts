/**
 * Доработки 17.12.2026, пакет 2: оплата последним шагом оформления (А1, П2), «Ожидают оплаты» (Ф4),
 * номер чека/перевода (Ф8), режим первого неполного месяца (Ф2), отчёт по ваучерам (В1-б).
 * Деньги — строки NUMERIC(14,2). Только типы и константы.
 */
import type { PageMeta } from './api.js';

// ---------------------------------------------------------------------------
// А1 / П2: оплата в конце формы оформления или записи на пробное
// ---------------------------------------------------------------------------
/** Блок «Принять оплату сейчас»: сумма и способ обязательны; номер — если способ его требует (Ф8). */
export interface SalePaymentInput {
  amount: string;
  methodId: string;
  /** Номер чека/перевода; обязателен, если у способа `requiresReference`. */
  externalReference?: string | null;
}

export const SALE_PAYMENT_STATUSES = ['PAID', 'NOT_PAID', 'FAILED'] as const;
/**
 * PAID — оплата проведена и сохранена; NOT_PAID — блок оплаты не передан (услуга «Без оплаты»);
 * FAILED — оплату провести не удалось: услуга/запись сохранены, оплаты нет.
 */
export type SalePaymentStatus = (typeof SALE_PAYMENT_STATUSES)[number];
export const SALE_PAYMENT_STATUS_LABELS: Record<SalePaymentStatus, string> = {
  PAID: 'Оплачено',
  NOT_PAID: 'Без оплаты',
  FAILED: 'Оплата не проведена',
};

export interface SalePaymentResult {
  status: SalePaymentStatus;
  message: string;
  /** Проведённая оплата (только при PAID). */
  paymentId: string | null;
  paymentNumber: string | null;
  /** Сколько из оплаты распределено на начисления и сколько осталось на лицевом счёте. */
  allocated: string | null;
  toBalance: string | null;
  /** Начисление первого месяца услуги/пробного, на которое пошла оплата, если оно сформировано. */
  chargeId: string | null;
  /** Некритичные предупреждения (например, номер уже использован). */
  warnings: PaymentWarning[];
}

// ---------------------------------------------------------------------------
// Ф8: предупреждения оплаты
// ---------------------------------------------------------------------------
export const PAYMENT_WARNING_CODES = ['DUPLICATE_REFERENCE'] as const;
export type PaymentWarningCode = (typeof PAYMENT_WARNING_CODES)[number];
export interface PaymentWarning {
  code: PaymentWarningCode;
  message: string;
  /** Оплаты организации с тем же номером у того же способа (не блокирует — Q-FB17-13). */
  paymentIds?: string[];
}

// ---------------------------------------------------------------------------
// «Без оплаты» (вычисляется, не хранится — ADR-087)
// ---------------------------------------------------------------------------
export const AWAITING_STATUSES = ['UNPAID', 'PARTIAL'] as const;
/** UNPAID — по первому начислению нет ни одной оплаты; PARTIAL — оплачено частично. */
export type AwaitingStatus = (typeof AWAITING_STATUSES)[number];
export const AWAITING_STATUS_LABELS: Record<AwaitingStatus, string> = {
  UNPAID: 'Без оплаты',
  PARTIAL: 'Оплачено частично',
};

// ---------------------------------------------------------------------------
// Ф4: GET /finance/awaiting-payment
// ---------------------------------------------------------------------------
export interface AwaitingPaymentQuery {
  branchId?: string;
  /** Только мои: продавец абонемента (или ответственный за запись на пробное) = текущий пользователь (Q-FB17-12). */
  mine?: boolean;
  status?: AwaitingStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AwaitingPaymentRow {
  /** Ключ строки: id услуги или записи на пробное. */
  rowId: string;
  kind: 'SERVICE' | 'TRIAL';
  child: { id: string; fullName: string; code: string };
  /** null для пробного занятия. */
  service: { id: string; tariff: string; category: string; startDate: string } | null;
  trial: { bookingId: string; date: string } | null;
  branch: { id: string; name: string };
  /** Сумма к оплате по начислениям услуги (остаток). */
  amountDue: string;
  status: AwaitingStatus;
  /** Продавец / ответственный. */
  responsible: { id: string; fullName: string } | null;
  /** Дата первого начисления (с какого дня «без оплаты»). */
  since: string;
  /** Первое неоплаченное начисление — для оплаты из строки (`chargeIds`). */
  chargeIds: string[];
}

export interface AwaitingPaymentResponse {
  items: AwaitingPaymentRow[];
  meta: PageMeta;
  totals: { amountDue: string; rows: number };
}

// ---------------------------------------------------------------------------
// Ф2: режим первого неполного месяца (ADR-085)
// ---------------------------------------------------------------------------
export const PARTIAL_FIRST_MONTH_MODES = ['PRORATE', 'FULL_THEN_RECALC'] as const;
export type PartialFirstMonthMode = (typeof PARTIAL_FIRST_MONTH_MODES)[number];
export const PARTIAL_FIRST_MONTH_MODE_LABELS: Record<PartialFirstMonthMode, string> = {
  PRORATE: 'Сразу начислять пропорционально (ТЗ 2.2.5)',
  FULL_THEN_RECALC: 'Начислять полностью, затем перерасчёт',
};
export const PARTIAL_FIRST_MONTH_TRIGGERS = ['AFTER_PAYMENT', 'AFTER_FIRST_LESSON'] as const;
export type PartialFirstMonthTrigger = (typeof PARTIAL_FIRST_MONTH_TRIGGERS)[number];
export const PARTIAL_FIRST_MONTH_TRIGGER_LABELS: Record<PartialFirstMonthTrigger, string> = {
  AFTER_PAYMENT: 'После оплаты начисления',
  AFTER_FIRST_LESSON: 'После первого проведённого занятия',
};

/** Снимок расчёта будущего перерасчёта: сохраняется в `ChargeCalculation.partialFirst`. */
export interface PartialFirstMonthSnapshot {
  trigger: PartialFirstMonthTrigger;
  /** Дата начала услуги. */
  from: string;
  /** K и N по ТЗ 2.2.5 (как при режиме PRORATE). */
  k: number | null;
  n: number | null;
  /** Сумма, которая была бы начислена в режиме PRORATE, и ожидаемый перерасчёт (отрицательная корректировка). */
  proratedAmount: string;
  expectedRecalc: string;
}

// ---------------------------------------------------------------------------
// А1 / Ф2: настройки организации (GET/PATCH /finance/settings)
// ---------------------------------------------------------------------------
export interface FinanceSettingsPatch {
  organizationId: string;
  partialFirstMonthMode?: PartialFirstMonthMode;
  partialFirstMonthTrigger?: PartialFirstMonthTrigger | null;
  /** Напоминание продавцу в конце дня о неоплаченных абонементах (по умолчанию выключено — Q-FB17-09). */
  awaitingReminderEnabled?: boolean;
  /** Время сети (Asia/Almaty) HH:MM. */
  awaitingReminderTime?: string;
}

// ---------------------------------------------------------------------------
// В1-а: компоненты начисления для ваучера
// ---------------------------------------------------------------------------
export const CHARGE_COMPONENT_LABELS = {
  parent: 'К оплате родителем',
  voucher: 'Ваучер (финансирование оператора)',
} as const;

// ---------------------------------------------------------------------------
// В1-б: отчёт для оператора ваучеров
// ---------------------------------------------------------------------------
export interface VoucherReportQuery {
  /** YYYY-MM */
  month: string;
  branchId?: string;
}

export type VoucherReportCell =
  'PRESENT' | 'ABSENT' | 'SICK' | 'VACATION' | 'NOT_ADMITTED' | 'NOT_MARKED';

export interface VoucherReportRow {
  child: { id: string; fullName: string; code: string };
  /** Только при праве `children.iin.read`; иначе null (столбец пуст). */
  iin: string | null;
  /** Номер заявки по ваучеру (`voucher_application_number`) — отдельного «номера ваучера» нет (Q-FB17-17). */
  voucherNumber: string | null;
  branch: { id: string; name: string };
  group: string | null;
  tariff: string;
  paymentType: 'VOUCHER' | 'VOUCHER_WITH_SURCHARGE';
  /** День месяца (1..31) → отметка. Отменённые и праздничные занятия не попадают. */
  attendance: Record<string, VoucherReportCell>;
  /** Проведённые занятия по ПО1: занятие состоялось и отмечено, ребёнок присутствовал. */
  heldLessons: number;
  /** Ваучерное финансирование начислений месяца (сумма к оплате оператором). */
  amountToPay: string;
}

export interface VoucherReport {
  month: string;
  branchId: string | null;
  /** IIN включён в отчёт (есть право). */
  iinIncluded: boolean;
  rows: VoucherReportRow[];
  totals: { rows: number; heldLessons: number; amountToPay: string };
}

export const VOUCHER_REPORT_COLUMNS = {
  child: 'Ребёнок',
  iin: 'ИИН',
  voucherNumber: 'Номер заявки по ваучеру',
  attendance: 'Посещаемость по дням',
  heldLessons: 'Проведено занятий',
  amountToPay: 'Сумма к оплате',
} as const;
