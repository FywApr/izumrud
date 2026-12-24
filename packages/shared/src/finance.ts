/**
 * Контракты модуля «Тарифы, финансы и клиентский сервис» (ТЗ 2.2.1–2.2.21).
 * Деньги — строки NUMERIC(14,2) («1234.50»); вычисления только на сервере (Decimal).
 */
import type { TariffCategory } from './enrollments.js';
import type {
  PartialFirstMonthMode,
  PartialFirstMonthSnapshot,
  PartialFirstMonthTrigger,
  PaymentWarning,
} from './finance-sale-payment.js';

// ---------------------------------------------------------------------------
// Режим начисления по категории тарифа (docs/finance-delta.md, решение 1)
// ---------------------------------------------------------------------------
export const BILLING_MODES = ['MONTHLY', 'ONE_TIME', 'MANUAL'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

/**
 * ТЗ 2.2.4: регулярное начисление основного обучения — 1 числа по каждой активной услуге.
 * Разовое занятие начисляется один раз. Индивидуальные, дополнительные и постановка — цена за
 * занятие / «часы» не утверждены (Q-FIN-05): автоначисления нет, начисление оформляет сотрудник.
 */
export const BILLING_MODE_BY_CATEGORY: Record<TariffCategory, BillingMode> = {
  GROUP: 'MONTHLY',
  VOUCHER: 'MONTHLY',
  VOUCHER_WITH_SURCHARGE: 'MONTHLY',
  SINGLE: 'ONE_TIME',
  TRIAL: 'MANUAL',
  INDIVIDUAL: 'MANUAL',
  ADDITIONAL: 'MANUAL',
  PROGRAM_STAGING: 'MANUAL',
};
export const BILLING_MODE_LABELS: Record<BillingMode, string> = {
  MONTHLY: 'Ежемесячно, 1 числа',
  ONE_TIME: 'Один раз за услугу',
  MANUAL: 'Вручную (правило не утверждено, Q-FIN-05)',
};

/** Основные услуги погашаются раньше дополнительных при равной дате (ТЗ 2.2.10). */
export const PRIMARY_CATEGORIES: readonly TariffCategory[] = [
  'GROUP',
  'VOUCHER',
  'VOUCHER_WITH_SURCHARGE',
  'INDIVIDUAL',
  'PROGRAM_STAGING',
];

// ---------------------------------------------------------------------------
// Начисления (ТЗ 2.2.4–2.2.6)
// ---------------------------------------------------------------------------
export const CHARGE_KINDS = ['MONTHLY', 'ONE_TIME', 'MANUAL', 'TRIAL'] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];
export const CHARGE_KIND_LABELS: Record<ChargeKind, string> = {
  MONTHLY: 'Ежемесячное',
  ONE_TIME: 'Разовое',
  MANUAL: 'Ручное',
  TRIAL: 'Пробное занятие',
};

export const CHARGE_STATUSES = ['UNPAID', 'PARTIAL', 'PAID', 'RECALCULATED'] as const;
export type ChargeStatus = (typeof CHARGE_STATUSES)[number];
export const CHARGE_STATUS_LABELS: Record<ChargeStatus, string> = {
  UNPAID: 'Не оплачено',
  PARTIAL: 'Частично',
  PAID: 'Оплачено',
  RECALCULATED: 'Перерасчитано',
};

/** Входные данные и результат расчёта начисления — сохраняются, сумма восстанавливается. */
export interface ChargeCalculation {
  mode: 'FULL' | 'PRORATED' | 'ONE_TIME' | 'MANUAL' | 'TRANSFER' | 'TRIAL';
  /** Цена тарифа по условиям услуги (историческая). */
  basePrice: string;
  /** Доплата родителя («Ваучер с доплатой»). */
  surcharge: string;
  /** Начисляемая часть месяца. */
  from: string;
  to: string;
  /** Выбранные дни ребёнка (ISO, 1 = пн). */
  weekdays: number[];
  /** N = max(занятий по тарифу, занятий за полный месяц по расписанию ребёнка); null — полный месяц. */
  n: number | null;
  tariffLessons: number | null;
  scheduleLessons: number | null;
  /** K — занятий с даты начала до конца месяца по расписанию ребёнка. */
  k: number | null;
  /** Цена ÷ N × K до ограничения. */
  proratedAmount: string | null;
  /** Сработало ограничение «не больше цены тарифа». */
  capped: boolean;
  /** Сумма до скидки. */
  beforeDiscount: string;
  discountType: string;
  discountPercent: string;
  discountAmount: string;
  discountApplied: boolean;
  /** Ваучерное финансирование — отдельный поток, в долг родителя не входит (ТЗ 2.1.13). */
  voucherFunding: string;
  /** Сумма к оплате родителем (образует задолженность). */
  total: string;
  notes: string[];
  /**
   * Части месяца при переводе (Замечания 30.11, 1.1): тренер, условия, даты, занятия, сумма —
   * данные для расчёта зарплаты тренеров.
   */
  segments?: MonthSegment[];
  /** Ф2 (ADR-085): снимок расчёта будущего перерасчёта «Неполный первый месяц» (режим FULL_THEN_RECALC). */
  partialFirst?: PartialFirstMonthSnapshot;
}

/** Часть расчётного месяца по одной версии условий (перевод между группами). */
export interface MonthSegment {
  conditionId: string | null;
  coachId: string | null;
  tariffId: string | null;
  from: string;
  to: string;
  weekdays: number[];
  /** Занятия месяца по расписанию этой версии условий (знаменатель). */
  lessonsInMonth: number;
  /** Занятия части. */
  lessons: number;
  /** Месячная цена части (часть родителя, после скидки). */
  monthlyPrice: string;
  /** Сумма части (части в сумме дают итог месяца, округление — до тиына, половина вверх). */
  amount: string;
}

export interface ChargeListItem {
  id: string;
  number: string;
  kind: ChargeKind;
  child: { id: string; fullName: string; code: string };
  branch: { id: string; name: string };
  /** `id = null` — начисление пробного занятия (услуги ребёнка нет). */
  service: { id: string | null; category: TariffCategory };
  tariff: { id: string; name: string };
  /** YYYY-MM */
  period: string;
  accrualDate: string;
  /** К оплате родителем (для ваучера — доплата родителя). */
  amount: string;
  /** В1-а: ваучерное финансирование отдельным компонентом; не входит в долг родителя. Всегда заполнено. */
  voucherFundingAmount?: string;
  adjustments: string;
  net: string;
  paid: string;
  remaining: string;
  status: ChargeStatus;
  hasAdjustments: boolean;
  createdAt: string;
}

export interface ChargeListResponse {
  items: ChargeListItem[];
  total: number;
  page: number;
  pageSize: number;
  totals: { amount: string; adjustments: string; net: string; paid: string; remaining: string };
}

export interface ChargeQuery {
  branchId?: string;
  childId?: string;
  serviceId?: string;
  period?: string;
  status?: ChargeStatus;
  category?: TariffCategory;
  directionId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export const ADJUSTMENT_KINDS = [
  'RECALC_SICK',
  'RECALC_VACATION',
  'RECALC_INDIVIDUAL',
  'RECALC_TRANSFER',
  'CORRECTION',
  'WRITE_OFF',
  'PRICE_CHANGE',
  'TRIAL_OFFSET',
  'TRIAL_CANCEL',
  'RECALC_PARTIAL_FIRST_MONTH',
] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
export const ADJUSTMENT_KIND_LABELS: Record<AdjustmentKind, string> = {
  RECALC_SICK: 'Перерасчёт по справке',
  RECALC_VACATION: 'Перерасчёт по отпуску',
  RECALC_INDIVIDUAL: 'Индивидуальный перерасчёт',
  RECALC_TRANSFER: 'Перерасчёт при переводе',
  CORRECTION: 'Корректировка начисления',
  WRITE_OFF: 'Списание долга',
  PRICE_CHANGE: 'Изменение цены тарифа',
  TRIAL_OFFSET: 'Зачёт оплаты пробного в абонемент',
  TRIAL_CANCEL: 'Отмена записи на пробное',
  RECALC_PARTIAL_FIRST_MONTH: 'Неполный первый месяц',
};
/** Перерасчёты (уменьшают начисленный доход) — в отличие от списания долга (ТЗ 2.2.17). */
export const RECALC_ADJUSTMENT_KINDS: readonly AdjustmentKind[] = [
  'RECALC_SICK',
  'RECALC_VACATION',
  'RECALC_INDIVIDUAL',
  'RECALC_TRANSFER',
  'RECALC_PARTIAL_FIRST_MONTH',
];

export interface AdjustmentView {
  id: string;
  number: string;
  kind: AdjustmentKind;
  chargeId: string;
  chargeNumber: string;
  /** Знак: отрицательная — уменьшает начисление. */
  amount: string;
  /** Итог начисления до и после операции. */
  netBefore: string;
  netAfter: string;
  reason: string;
  postingPeriod: string;
  /** Корректировка закрытого периода — проводится в текущем периоде со ссылкой на исходный. */
  priorPeriod: boolean;
  recalculationId: string | null;
  taskId: string | null;
  author: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface AllocationView {
  id: string;
  chargeId: string;
  chargeNumber: string;
  period: string;
  paymentId: string | null;
  paymentNumber: string | null;
  source: 'PAYMENT' | 'BALANCE';
  amount: string;
  explicit: boolean;
  /** Автозачёт остатка при ежемесячном начислении (Замечания 30.11, 1.1). */
  automatic: boolean;
  author: { id: string; fullName: string } | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: { id: string; fullName: string } | null;
  revokeReason: string | null;
}

export interface ChargeDetail extends ChargeListItem {
  /** Запись на пробное, по которой выставлено начисление (kind = TRIAL). */
  trialBookingId: string | null;
  calculation: ChargeCalculation;
  voucherFunding: string;
  reason: string | null;
  condition: {
    id: string;
    version: number;
    validFrom: string;
    validTo: string | null;
    basePrice: string;
    finalPrice: string;
    discountType: string;
    discountPercent: string;
  } | null;
  priceVersion: { id: string; amount: string; effectiveFrom: string; scope: string } | null;
  adjustmentsList: AdjustmentView[];
  allocations: AllocationView[];
  recalculations: { id: string; number: string; kind: RecalcKind; status: RecalcStatus }[];
  tasks: { id: string; number: string; title: string; status: string }[];
  author: { id: string; fullName: string } | null;
  periodClosed: boolean;
}

// ---------------------------------------------------------------------------
// Способы оплаты (ТЗ 2.2.7)
// ---------------------------------------------------------------------------
export interface PaymentMethodView {
  id: string;
  name: string;
  channel: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  /** Ф8: номер чека/перевода обязателен при оплате этим способом. Всегда заполнено. */
  requiresReference?: boolean;
  paymentsCount: number;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Оплаты и распределение (ТЗ 2.2.8–2.2.10)
// ---------------------------------------------------------------------------
export const PAYMENT_SOURCES = ['MANUAL', 'BANK'] as const;
export type PaymentSource = (typeof PAYMENT_SOURCES)[number];
export const PAYMENT_SOURCE_LABELS: Record<PaymentSource, string> = {
  MANUAL: 'Ручная',
  BANK: 'Банк',
};

export interface PaymentInput {
  childId: string;
  amount: string;
  methodId: string;
  paidOn: string;
  purpose?: string | null;
  comment?: string | null;
  sellerId?: string | null;
  /** Явное назначение на начисления (приоритет над порядком по умолчанию). */
  chargeIds?: string[];
  /** Ф8: номер чека/перевода (до 100 символов); обязателен для способов с `requiresReference`. */
  externalReference?: string | null;
  /** Ключ повтора формы: повторная отправка не создаёт вторую оплату. */
  requestKey: string;
}

export interface PaymentView {
  id: string;
  number: string;
  child: { id: string; fullName: string; code: string };
  branch: { id: string; name: string };
  method: { id: string; name: string; channel: string | null };
  amount: string;
  allocated: string;
  /** Не распределено — на лицевом счёте ребёнка. */
  toBalance: string;
  paidOn: string;
  purpose: string | null;
  comment: string | null;
  source: PaymentSource;
  receipt: { fileId: string; name: string } | null;
  seller: { id: string; fullName: string } | null;
  author: { id: string; fullName: string } | null;
  createdAt: string;
  bankOperationId: string | null;
  /** Ф8: номер чека/перевода. Всегда заполнено (null — не указан). */
  externalReference?: string | null;
}

export interface PaymentDetail extends PaymentView {
  allocations: AllocationView[];
}

/** Ответ POST /finance/payments: оплата и некритичные предупреждения (Ф8). */
export interface PaymentCreateResult extends PaymentDetail {
  duplicate: boolean;
  warnings?: PaymentWarning[];
}

export interface PaymentListResponse {
  items: PaymentView[];
  total: number;
  page: number;
  pageSize: number;
  totals: { amount: string };
}

export interface PaymentQuery {
  branchId?: string;
  childId?: string;
  methodId?: string;
  from?: string;
  to?: string;
  authorId?: string;
  source?: PaymentSource;
  category?: TariffCategory;
  directionId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

/** Предпросмотр распределения до сохранения оплаты. */
export interface AllocationPreview {
  lines: {
    chargeId: string;
    chargeNumber: string;
    period: string;
    title: string;
    amount: string;
  }[];
  toBalance: string;
  debtBefore: string;
  debtAfter: string;
}

export interface ReallocateInput {
  reason: string;
  /** Новое распределение платежа; остаток — на лицевой счёт. */
  lines: { chargeId: string; amount: string }[];
  expectedVersion: string;
}

// ---------------------------------------------------------------------------
// Лицевой счёт (ТЗ 2.2.11)
// ---------------------------------------------------------------------------
export interface AccountSummary {
  childId: string;
  /** Организация ребёнка (способы оплаты — только этой организации). */
  organizationId: string;
  /** Остаток лицевого счёта (оплаты − возвраты − распределения + корректировки счёта). */
  balance: string;
  /** Зарезервировано под ожидающие возвраты. */
  reserved: string;
  /** Доступно к зачёту. */
  available: string;
  debt: string;
  charged: string;
  adjusted: string;
  paid: string;
  refunded: string;
  /** Неоплаченные начисления (для зачёта). */
  openCharges: { id: string; number: string; period: string; title: string; remaining: string }[];
  /** Версия для защиты от одновременных изменений (число операций). */
  version: string;
}

export const ACCOUNT_ENTRY_KINDS = [
  'CHARGE',
  'ADJUSTMENT',
  'PAYMENT',
  'ALLOCATION',
  'ALLOCATION_REVOKED',
  'REFUND',
  'ACCOUNT_ADJUSTMENT',
] as const;
export type AccountEntryKind = (typeof ACCOUNT_ENTRY_KINDS)[number];

/** Строка финансовой истории ребёнка: долг и остаток после операции. */
export interface AccountEntry {
  at: string;
  kind: AccountEntryKind;
  ref: { type: string; id: string; number: string | null };
  description: string;
  /** Изменение задолженности и остатка счёта операцией. */
  debtDelta: string;
  balanceDelta: string;
  debtAfter: string;
  balanceAfter: string;
  author: { id: string; fullName: string } | null;
}

export interface StatementMonth {
  month: string;
  charged: string;
  recalculated: string;
  paid: string;
  refunded: string;
  closingDebt: string;
  closingBalance: string;
}

export interface AccountStatement {
  child: { id: string; fullName: string; code: string };
  from: string;
  to: string;
  months: StatementMonth[];
  opening: { debt: string; balance: string };
  closing: { debt: string; balance: string };
  generatedAt: string;
}

export interface AccountListItem {
  child: { id: string; fullName: string; code: string; status: string };
  branch: { id: string; name: string } | null;
  balance: string;
  reserved: string;
  available: string;
  debt: string;
}

// ---------------------------------------------------------------------------
// Возвраты и обязательства (ТЗ 2.2.12, 2.2.18)
// ---------------------------------------------------------------------------
export const REFUND_BASES = ['EXPULSION', 'RECALCULATION', 'ERRONEOUS_PAYMENT', 'OTHER'] as const;
export type RefundBasis = (typeof REFUND_BASES)[number];
export const REFUND_BASIS_LABELS: Record<RefundBasis, string> = {
  EXPULSION: 'Отчисление',
  RECALCULATION: 'Перерасчёт',
  ERRONEOUS_PAYMENT: 'Ошибочный платёж',
  OTHER: 'Другое',
};
export const REFUND_STATUSES = ['PENDING', 'DONE', 'CANCELLED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];
export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  PENDING: 'Ожидает',
  DONE: 'Выполнен',
  CANCELLED: 'Отменён',
};

export interface RefundInput {
  childId: string;
  amount: string;
  basis: RefundBasis;
  reason: string;
  sourcePaymentId?: string | null;
  sourceChargeId?: string | null;
  requestKey: string;
}

export interface RefundView {
  id: string;
  number: string;
  child: { id: string; fullName: string; code: string } | null;
  branch: { id: string; name: string } | null;
  amount: string;
  basis: RefundBasis;
  reason: string;
  status: RefundStatus;
  source: { type: 'PAYMENT' | 'CHARGE' | 'BANK_OPERATION'; id: string; number: string | null };
  application: { fileId: string; name: string } | null;
  requestedBy: { id: string; fullName: string } | null;
  requestedAt: string;
  completedBy: { id: string; fullName: string } | null;
  completedAt: string | null;
  completionNote: string | null;
  cancelReason: string | null;
  taskId: string | null;
}

export const OBLIGATION_STATUSES = ['AVAILABLE', 'REFUND_REQUESTED', 'REFUNDED'] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];
export const OBLIGATION_STATUS_LABELS: Record<ObligationStatus, string> = {
  AVAILABLE: 'Доступен к зачёту',
  REFUND_REQUESTED: 'Возврат запрошен',
  REFUNDED: 'Возвращён',
};

export interface ObligationRow {
  child: { id: string; fullName: string; code: string; status: string };
  branch: { id: string; name: string } | null;
  expelledOn: string | null;
  balance: string;
  reserved: string;
  refunded: string;
  status: ObligationStatus;
}

// ---------------------------------------------------------------------------
// Должники (ТЗ 2.2.13–2.2.14)
// ---------------------------------------------------------------------------
export interface DebtorRow {
  child: { id: string; fullName: string; code: string; status: string };
  parent: {
    id: string;
    fullName: string;
    phone: string | null;
    whatsappPhone: string | null;
  } | null;
  branch: { id: string; name: string } | null;
  groups: { id: string; name: string }[];
  debt: string;
  daysOverdue: number;
  oldestChargeDate: string;
  lastChargeDate: string;
  responsible: { id: string; fullName: string } | null;
  lastContact: { at: string; result: string; type: string } | null;
  promisedPaymentOn: string | null;
  promiseOverdue: boolean;
  /** Бейдж: «Новый» / «Хронический (N мес.)». */
  badge: { kind: 'NEW' | 'CHRONIC'; months: number };
}

export interface DebtorQuery {
  branchId?: string;
  coachId?: string;
  responsibleId?: string;
  period?: string;
  includeExpelled?: boolean;
  minDebt?: string;
  minDays?: number;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface DebtorListResponse {
  items: DebtorRow[];
  total: number;
  page: number;
  pageSize: number;
  totalDebt: string;
}

export interface DebtorDynamicsPoint {
  month: string;
  total: number;
  newCount: number;
  chronic: number;
  amount: string;
  /** Срез хранится (месяц завершён) или рассчитан на сегодня. */
  source: 'SNAPSHOT' | 'LIVE';
}

export interface DebtorSummary {
  month: string;
  total: number;
  newCount: number;
  chronic: number;
  amount: string;
  dynamics: DebtorDynamicsPoint[];
}

export interface PromiseInput {
  promisedPaymentOn: string;
  result: string;
  type: 'CALL' | 'MESSAGE' | 'MEETING' | 'OTHER';
  comment?: string | null;
  branchId?: string | null;
}

// ---------------------------------------------------------------------------
// Перерасчёты (ТЗ 2.2.15–2.2.17, 2.1.13)
// ---------------------------------------------------------------------------
export const RECALC_KINDS = ['SICK', 'VACATION', 'INDIVIDUAL', 'TRANSFER'] as const;
export type RecalcKind = (typeof RECALC_KINDS)[number];
export const RECALC_KIND_LABELS: Record<RecalcKind, string> = {
  SICK: 'По медицинской справке',
  VACATION: 'По отпуску',
  INDIVIDUAL: 'Индивидуальный',
  TRANSFER: 'Перевод в середине месяца',
};
export const RECALC_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type RecalcStatus = (typeof RECALC_STATUSES)[number];
export const RECALC_STATUS_LABELS: Record<RecalcStatus, string> = {
  PENDING: 'На согласовании',
  APPROVED: 'Проведён',
  REJECTED: 'Отклонён',
  CANCELLED: 'Отменён',
};
/** Лимит отпуска ребёнка: 30 календарных дней в календарный год для всех групп (ТЗ 2.2.16). */
export const VACATION_DAYS_PER_YEAR = 30;
/** Порог болезни «10+ дней подряд» (ТЗ 2.2.15): граница не утверждена (Q-FIN-03). */
export const SICK_THRESHOLD_DAYS = 10;

export interface RecalcInput {
  kind: Exclude<RecalcKind, 'TRANSFER'>;
  childId: string;
  serviceId: string;
  periodFrom: string;
  periodTo: string;
  basis: string;
  /** Справка о болезни из документов ребёнка (ТЗ 2.2.15). */
  childDocumentId?: string | null;
  /** Индивидуальный: основание — заявление или докладная (ТЗ 2.2.17). */
  basisType?: 'APPLICATION' | 'MEMO' | null;
  /** Индивидуальный: сумма корректировки, предлагаемая автором. */
  requestedAmount?: string | null;
  chargeId?: string | null;
  requestKey: string;
}

export interface RecalcWarnings {
  /** Отпуск: использовано дней в году (без двойного учёта пересечений), превышение. */
  vacation: { year: number; usedDays: number; requestDays: number; exceededBy: number } | null;
  /** Справка: дней подряд и неоднозначность порога «10+». */
  sick: { consecutiveDays: number; thresholdAmbiguous: boolean; meetsStrict: boolean } | null;
  /** Табель за период (только для сверки достоверности справки). */
  attendance: { present: number; absent: number; sick: number; other: number } | null;
  messages: string[];
}

export interface RecalcView {
  id: string;
  number: string;
  kind: RecalcKind;
  status: RecalcStatus;
  child: { id: string; fullName: string; code: string };
  branch: { id: string; name: string };
  service: { id: string; category: TariffCategory; tariffName: string };
  charge: { id: string; number: string; period: string; net: string } | null;
  periodFrom: string;
  periodTo: string;
  days: number;
  basis: string;
  basisType: 'APPLICATION' | 'MEMO' | null;
  document: { id: string; title: string | null; type: string } | null;
  requestedAmount: string | null;
  /** Справочный расчёт (не утверждённая формула) — не проводится автоматически. */
  estimate: { amount: string; note: string } | null;
  approvedAmount: string | null;
  warnings: RecalcWarnings;
  decidedBy: { id: string; fullName: string } | null;
  decidedAt: string | null;
  decisionComment: string | null;
  adjustmentId: string | null;
  taskId: string | null;
  taskNumber: string | null;
  author: { id: string; fullName: string } | null;
  createdAt: string;
  /** Предупреждение для сотрудника по неутверждённым правилам. */
  ruleNotice: string | null;
}

export interface RecalcDecisionInput {
  decision: 'APPROVE' | 'REJECT';
  /** Сумма уменьшения начисления, утверждённая согласующим. */
  amount?: string | null;
  chargeId?: string | null;
  comment: string;
}

/**
 * Перевод в середине месяца (Замечания 30.11, 1.1; Q-CF-03/04): стоимость каждой части =
 * цена части ÷ все занятия месяца по расписанию этой части × занятия части. Неизменный тариф
 * (тот же тариф и та же цена) — за месяц ровно цена. Проведение — только согласованием заявления.
 */
export interface TransferRecalcPart extends MonthSegment {
  /** Календарных дней части (справочно). */
  days: number;
}

export interface TransferRecalcPreview {
  transferId: string;
  month: string;
  daysInMonth: number;
  before: TransferRecalcPart | null;
  after: TransferRecalcPart;
  /** Части месяца с тренером и условиями — данные для расчёта зарплаты. */
  segments: MonthSegment[];
  /** Тариф и цена не менялись — итог ровно цена. */
  sameTariff: boolean;
  total: string;
  charged: { chargeId: string; number: string; net: string } | null;
  difference: string;
  ruleSource: string;
  ruleNotice: string;
  alreadyPosted: boolean;
  /** Прежнее правило (календарные дни, предел — более дорогой абонемент): только справка, не применяется. */
  legacyDaysRule: { total: string; cap: string; capped: boolean; source: string };
}

// ---------------------------------------------------------------------------
// Массовый перерасчёт тарифа (ТЗ 2.2.1)
// ---------------------------------------------------------------------------
/** Новая цена при изменении задним числом: версия цены создаётся при подтверждении. */
export interface MassRecalcPriceInput {
  amount: string;
  /** Первое число текущего или прошлого месяца. */
  effectiveFrom: string;
  scope: 'NETWORK' | 'CITY' | 'BRANCHES';
  city?: string;
  branchIds?: string[];
  coachCategoryId?: string;
  surchargeAmount?: string;
  comment?: string;
}

export interface MassRecalcInput {
  /** Обычный путь: существующая версия цены и 1-е число будущего месяца. */
  priceVersionId?: string;
  effectiveFrom?: string;
  reason: string;
  requestKey: string;
  /**
   * Задним числом (Замечания 30.11, 1.2): вместо `priceVersionId` передаётся новая цена `price`.
   * Требует права `finance.tariffs.price_retroactive` и причины; начисления прошлых месяцев не
   * изменяются — разница проводится корректировками PRICE_CHANGE в текущем периоде.
   */
  retroactive?: boolean;
  price?: MassRecalcPriceInput;
}

/** Начисление, затронутое изменением цены задним числом. */
export interface MassRecalcChargeRow {
  chargeId: string;
  number: string;
  period: string;
  serviceId: string | null;
  child: { id: string; fullName: string };
  branch: { id: string; name: string };
  /** Сумма начисления при выставлении и итог с учётом прежних корректировок. */
  oldAmount: string;
  oldNet: string;
  /** Сумма начисления, рассчитанная по новой цене (пропорция и скидка — из расчёта начисления). */
  newAmount: string;
  /** newAmount − oldAmount: положительная увеличивает долг, отрицательная — возвращает оплату на счёт. */
  difference: string;
  newNet: string;
  paid: string;
  note: string | null;
}

export interface MassRecalcPreview {
  tariff: { id: string; name: string };
  priceVersion: { id: string; amount: string; effectiveFrom: string; scope: string };
  effectiveFrom: string;
  retroactive: boolean;
  services: number;
  children: number;
  rows: {
    serviceId: string;
    child: { id: string; fullName: string };
    branch: { id: string; name: string };
    oldPrice: string;
    newPrice: string;
    oldFinal: string;
    newFinal: string;
  }[];
  /** Только задним числом: начисления и итоговая разница. */
  charges: MassRecalcChargeRow[];
  totalDifference: string;
  skipped: { serviceId: string; reason: string }[];
  skippedCharges: { chargeId: string; number: string; reason: string }[];
}

export interface MassRecalcView {
  id: string;
  tariffId: string;
  priceVersionId: string;
  previousPriceVersionId: string | null;
  effectiveFrom: string;
  reason: string;
  services: number;
  children: number;
  retroactive: boolean;
  adjustmentsTotal: string | null;
  author: { id: string; fullName: string } | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Периоды и сверка (ТЗ 2.2.4, 2.2.11)
// ---------------------------------------------------------------------------
export interface PeriodView {
  month: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedBy: { id: string; fullName: string } | null;
  totals: { charged: string; adjusted: string; paid: string; refunded: string } | null;
}

export interface ReconciliationSide {
  charged: string;
  adjusted: string;
  paid: string;
  refunded: string;
  accountAdjusted: string;
}

export interface ReconciliationRow {
  child: { id: string; fullName: string; code: string };
  opening: string;
  left: string;
  right: string;
  difference: string;
  issues: string[];
}

export interface ReconciliationResult {
  scope: { organizationId: string | null; branchId: string | null; childId: string | null };
  from: string;
  to: string;
  flows: ReconciliationSide;
  opening: { debt: string; balance: string };
  closing: { debt: string; balance: string };
  /** Начислено − перерасчёты − (оплачено − возвраты) + входящее (долг − остаток). */
  left: string;
  /** Долг − остаток на конец периода. */
  right: string;
  difference: string;
  balanced: boolean;
  issues: ReconciliationRow[];
  checkedChildren: number;
}

// ---------------------------------------------------------------------------
// Банк и нераспознанные оплаты (ТЗ 2.2.20–2.2.21)
// ---------------------------------------------------------------------------
export const BANK_OPERATION_STATUSES = ['UNMATCHED', 'MATCHED', 'REFUNDED'] as const;
export type BankOperationStatus = (typeof BANK_OPERATION_STATUSES)[number];
export const BANK_OPERATION_STATUS_LABELS: Record<BankOperationStatus, string> = {
  UNMATCHED: 'Не разобрано',
  MATCHED: 'Привязано',
  REFUNDED: 'Возврат',
};
export const MATCH_BASES = ['INVOICE', 'CHILD_CODE', 'CHILD_IIN', 'PARENT_IIN', 'MANUAL'] as const;
export type MatchBasis = (typeof MATCH_BASES)[number];
export const MATCH_BASIS_LABELS: Record<MatchBasis, string> = {
  INVOICE: 'Номер счёта',
  CHILD_CODE: 'Код ребёнка',
  CHILD_IIN: 'ИИН ребёнка',
  PARENT_IIN: 'ИИН родителя',
  MANUAL: 'Ручная привязка',
};

/** Общие поля банковской операции, к которым адаптер приводит формат банка (ТЗ 2.2.21). */
export interface NormalizedBankOperation {
  source: string;
  externalId: string;
  amount: string;
  operationDate: string;
  purpose: string | null;
  payerName: string | null;
  /** ИИН плательщика/ребёнка из назначения — хранится только хеш. */
  payerIin: string | null;
  invoiceNumber: string | null;
  methodId: string | null;
  isTest: boolean;
}

export interface BankOperationView {
  id: string;
  source: string;
  externalId: string;
  amount: string;
  operationDate: string;
  purpose: string | null;
  payerName: string | null;
  invoiceNumber: string | null;
  status: BankOperationStatus;
  isTest: boolean;
  suggestedChild: { id: string; fullName: string; code: string } | null;
  child: { id: string; fullName: string; code: string } | null;
  matchBasis: MatchBasis | null;
  matchNote: string | null;
  payment: { id: string; number: string } | null;
  processedBy: { id: string; fullName: string } | null;
  processedAt: string | null;
  createdAt: string;
  events: {
    at: string;
    action: string;
    comment: string | null;
    actor: { id: string; fullName: string } | null;
  }[];
}

export interface BankIntegrationStatus {
  adapters: { code: string; name: string; status: 'AWAITING_ACCESS' | 'CONNECTED' }[];
  message: string;
}

// ---------------------------------------------------------------------------
// Счёт к оплате (ТЗ 2.2.10: единый счёт по ребёнку с расшифровкой)
// ---------------------------------------------------------------------------
export interface InvoiceView {
  id: string;
  number: string;
  child: { id: string; fullName: string; code: string };
  amount: string;
  lines: { chargeId: string; number: string; period: string; title: string; remaining: string }[];
  createdAt: string;
  author: { id: string; fullName: string } | null;
}

// ---------------------------------------------------------------------------
// Отчёты (ТЗ 2.2.19) и сводка главного экрана
// ---------------------------------------------------------------------------
export const FINANCE_REPORTS = [
  'payment-methods',
  'charges',
  'receipts',
  'debts',
  'accounts',
  'refunds',
  'reconciliation',
] as const;
export type FinanceReportKind = (typeof FINANCE_REPORTS)[number];
export const FINANCE_REPORT_LABELS: Record<FinanceReportKind, string> = {
  'payment-methods': 'По способам оплаты',
  charges: 'По начислениям',
  receipts: 'По поступлениям',
  debts: 'По задолженности',
  accounts: 'По лицевым счетам',
  refunds: 'По возвратам',
  reconciliation: 'Финансовая сверка',
};
/** К какой категории относится сумма отчёта: не смешиваем доход и деньги (ТЗ 2.2.4, 2.5.16). */
export const AMOUNT_NATURES = ['ACCRUAL', 'CASH', 'DEBT', 'LIABILITY'] as const;
export type AmountNature = (typeof AMOUNT_NATURES)[number];
export const AMOUNT_NATURE_LABELS: Record<AmountNature, string> = {
  ACCRUAL: 'Начисления (доход)',
  CASH: 'Поступления (деньги)',
  DEBT: 'Задолженность клиентов',
  LIABILITY: 'Обязательства школы',
};

export interface FinanceReportQuery {
  from?: string;
  to?: string;
  organizationId?: string;
  branchId?: string;
  methodId?: string;
  category?: TariffCategory;
  directionId?: string;
  authorId?: string;
}

export interface FinanceReport {
  kind: FinanceReportKind;
  title: string;
  nature: AmountNature;
  columns: { key: string; label: string; money?: boolean }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, string | number | null>;
  generatedAt: string;
}

export interface FinanceSummary {
  from: string;
  to: string;
  payments: { amount: string; count: number; nature: 'CASH' };
  charges: { amount: string; net: string; count: number; nature: 'ACCRUAL' };
  debt: { amount: string; debtors: number; nature: 'DEBT' };
  accounts: { balance: string; reserved: string; children: number; nature: 'LIABILITY' };
  unmatched: number;
  pendingRefunds: number;
  pendingRecalcs: number;
  bank: BankIntegrationStatus;
}

/** Настройки финансов организации (технические; бизнес-правила — только по ТЗ). */
export interface FinanceSettingsView {
  organizationId: string;
  /** С какого месяца выполняется автоначисление (YYYY-MM); null — не запущено. */
  accrualStartMonth: string | null;
  /** Автозачёт доступного остатка лицевого счёта в ежемесячное начисление (Замечания 30.11, 1.1). */
  autoOffsetOnAccrual: boolean;
  /** Ф2: режим первого неполного месяца (по умолчанию PRORATE). Всегда заполнено. */
  partialFirstMonthMode?: PartialFirstMonthMode;
  /** Момент перерасчёта; null — не выбран (режим FULL_THEN_RECALC включить нельзя). */
  partialFirstMonthTrigger?: PartialFirstMonthTrigger | null;
  /** Когда включён режим FULL_THEN_RECALC (услуги, созданные позже, считаются по нему). */
  partialFirstMonthSince?: string | null;
  /** Напоминание продавцу о неоплаченных абонементах (по умолчанию выключено). */
  awaitingReminderEnabled?: boolean;
  awaitingReminderTime?: string;
}

/** «К оплате» при оформлении абонемента (Замечания 30.11, 1.1): оплата — полная цена. */
export interface EnrollmentPayable {
  serviceId: string;
  /** Расчётный месяц (YYYY-MM). */
  month: string;
  /** Полная цена абонемента (часть родителя) — столько платит родитель. */
  fullPrice: string;
  /** Стоимость месяца по занятиям ребёнка (начисление); null — начисления нет (ручная категория). */
  monthCharge: string | null;
  mode: ChargeCalculation['mode'] | null;
  /** Ожидаемый остаток на лицевом счёте после оплаты полной цены: полная цена − начисление месяца. */
  expectedBalanceRemainder: string;
  chargeId: string | null;
  /** Остаток будет автоматически засчитан при ежемесячном начислении следующего месяца. */
  autoOffsetNextMonth: boolean;
  /** К оплате без учёта зачёта пробного. */
  trialOffset: TrialOffsetCandidate | null;
}

// ---------------------------------------------------------------------------
// Платное пробное: зачёт оплаты в абонемент (Замечания 30.11, 1.5)
// ---------------------------------------------------------------------------
export interface TrialOffsetCandidate {
  trialBookingId: string;
  chargeId: string;
  chargeNumber: string;
  lessonDate: string;
  /** Оплаченная стоимость пробного — сумма зачёта. */
  amount: string;
  /** Последний день окна зачёта (включительно, в зоне филиала). */
  windowEnd: string;
  /** Окно истекло: зачёт только по решению руководителя (право + причина). */
  late: boolean;
  canApplyLate: boolean;
}

export interface TrialOffsetInput {
  trialBookingId: string;
  serviceId: string;
  requestKey: string;
  /** Обязательна при зачёте после окна. */
  reason?: string | null;
}

export interface TrialOffsetResult {
  id: string;
  trialBookingId: string;
  serviceId: string;
  chargeId: string;
  /** Оплата пробного, возвращённая на лицевой счёт корректировкой. */
  amount: string;
  /** Зачтено в начисление абонемента. */
  allocated: string;
  /** Осталось на лицевом счёте (если начисление меньше оплаты пробного). */
  toBalance: string;
  late: boolean;
  duplicate: boolean;
}
