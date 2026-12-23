import type { RoyaltyModel } from './franchise.js';

/**
 * Реестр роялти франчайзи (ТЗ 2.5.9, 2.5.12; этап 7, пакет G; ADR-065). Деньги — строки `NUMERIC(14,2)`.
 * Реестр отдельный от долгов детей и лицевых счетов.
 */

/** Версия методики расчёта базы процента; хранится в снимке (Q-FR-01a — методика не утверждена заказчиком). */
export const ROYALTY_METHODOLOGY_VERSION = 'royalty-base-v1';

/**
 * Статус строки реестра. DRAFT — только предварительный расчёт (в реестре не хранится); остальные выводятся
 * из начислено/оплачено: «Просрочено» и «Скорректировано» — признаки (`overdue`, `adjusted`), не отдельные статусы.
 */
export const ROYALTY_STATUSES = ['DRAFT', 'ACCRUED', 'PARTIALLY_PAID', 'PAID'] as const;
export type RoyaltyStatus = (typeof ROYALTY_STATUSES)[number];
export const ROYALTY_STATUS_LABELS: Record<RoyaltyStatus, string> = {
  DRAFT: 'Предварительный расчёт',
  ACCRUED: 'Начислено',
  PARTIALLY_PAID: 'Оплачено частично',
  PAID: 'Оплачено',
};

/** Причина, по которой начисление не создано. */
export const ROYALTY_SKIP_REASONS = [
  'NOT_FRANCHISE',
  'MONTH_NOT_CLOSED',
  'NO_PACKAGE',
  'MODEL_NONE',
  'BEFORE_START',
  'RATES_MISSING',
] as const;
export type RoyaltySkipReason = (typeof ROYALTY_SKIP_REASONS)[number];
export const ROYALTY_SKIP_LABELS: Record<RoyaltySkipReason, string> = {
  NOT_FRANCHISE: 'Организация не является франчайзи',
  MONTH_NOT_CLOSED: 'Месяц ещё не закончился',
  NO_PACKAGE: 'На конец месяца не было назначенного пакета',
  MODEL_NONE: 'Модель роялти не включена («Не начисляется»)',
  BEFORE_START: 'Месяц раньше даты начала роялти',
  RATES_MISSING: 'В версии пакета не заданы ставки',
};

/** Разложение расчёта (снимок). Суммы — строки. */
export interface RoyaltyCalculation {
  methodologyVersion: string;
  formula: string;
  packageVersion: {
    id: string;
    packageCode: string;
    packageName: string;
    version: number;
    royaltyStartDate: string | null;
    paymentTermDays: number | null;
  };
  /** Только для моделей с процентом. */
  base: null | {
    appliedToMain: string;
    releasedFromMain: string;
    /** До усечения снизу нулём (отрицательная база = возвраты/отзывы больше поступлений месяца). */
    net: string;
    /** Справочно: возвраты DONE месяца (уже учтены отзывом распределения — повторно не вычитаются). */
    refundsDoneInfo: string;
    allocationsApplied: number;
    allocationsReleased: number;
  };
}

export interface RoyaltyAdjustmentView {
  id: string;
  amount: string;
  reason: string;
  createdAt: string;
  createdBy: { id: string; fullName: string } | null;
}

export interface RoyaltyPaymentView {
  id: string;
  amount: string;
  paidOn: string;
  method: string | null;
  comment: string | null;
  /** Для сторно: причина и ссылка на сторнируемую оплату. */
  reason: string | null;
  reversesId: string | null;
  /** Оплата уже сторнирована. */
  reversed: boolean;
  createdAt: string;
  createdBy: { id: string; fullName: string } | null;
}

export interface RoyaltyRowView {
  /** NULL у предварительного расчёта (DRAFT). */
  id: string | null;
  organization: { id: string; name: string };
  month: string;
  status: RoyaltyStatus;
  model: RoyaltyModel;
  packageVersionId: string;
  fixedPart: string;
  percent: string | null;
  baseAmount: string | null;
  percentPart: string;
  /** Начислено по расчёту (снимок). */
  accrued: string;
  /** Сумма корректировок (±). */
  adjustments: string;
  /** Итого к оплате с учётом корректировок. */
  total: string;
  paid: string;
  debt: string;
  dueDate: string | null;
  overdue: boolean;
  adjusted: boolean;
  createdAt: string | null;
}

export interface RoyaltyDetailView extends RoyaltyRowView {
  calculation: RoyaltyCalculation;
  adjustmentsHistory: RoyaltyAdjustmentView[];
  payments: RoyaltyPaymentView[];
}

export interface RoyaltyCalculateRequest {
  organizationId: string;
  month: string;
}

export type RoyaltyCalculateResult =
  | { outcome: 'CREATED' | 'EXISTS'; accrual: RoyaltyDetailView }
  | { outcome: 'NOT_ACCRUED'; reason: RoyaltySkipReason; message: string };

/** Пакетный расчёт «все франчайзи за закрытый месяц»: результат по каждой организации (повтор идемпотентен). */
export interface RoyaltyBatchRowView {
  organizationId: string;
  organizationName: string;
  outcome: 'CREATED' | 'EXISTS' | 'NOT_ACCRUED' | 'ERROR';
  accrualId: string | null;
  /** Причина пропуска (для NOT_ACCRUED), например RATES_MISSING. */
  reason: RoyaltySkipReason | null;
  message: string | null;
}

export interface RoyaltyBatchResult {
  month: string;
  totals: {
    organizations: number;
    created: number;
    existing: number;
    notAccrued: number;
    errors: number;
  };
  rows: RoyaltyBatchRowView[];
}

export interface RoyaltyPreviewResult {
  /** Расчёт по текущим данным; в реестр не записывается. */
  draft: RoyaltyDetailView | null;
  skipped: { reason: RoyaltySkipReason; message: string } | null;
  /** Если за месяц уже есть снимок: расхождение текущей базы со снимком (для решения о корректировке). */
  existing: { id: string; baseAmount: string | null; accrued: string; difference: string } | null;
}

export interface RoyaltySummaryView {
  organizationId: string | null;
  accrued: string;
  adjustments: string;
  paid: string;
  debt: string;
  overdueDebt: string;
  overdueCount: number;
  rows: number;
}
