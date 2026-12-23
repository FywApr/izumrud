import type { Paginated } from './api.js';

/**
 * Контракты ОПиУ, реестра расходов и снимков периодов (ТЗ 2.5.16, 2.5.8; ADR-062, ADR-067; этап 7, пакет E).
 * Деньги — строки с двумя знаками (`"1234.50"`), на сервере — NUMERIC(14,2). Месяц — `YYYY-MM-01`.
 */

export const PNL_METHODOLOGY_VERSION = 'pnl-1';
export const PNL_NO_DIRECTION_LABEL = 'Без направления';

/** Вопросы, по которым величина недоступна или классификация не утверждена (docs/open-questions.md «Этап 7»). */
export const PNL_QUESTIONS = {
  RECOGNITION: 'Q-FIN-OPIU-01',
  QUESTIONED: 'Q-FIN-OPIU-02',
  ALLOCATION: 'Q-FIN-OPIU-03',
  FIXATION: 'Q-FIN-OPIU-04',
  DIRECTION: 'Q-FIN-OPIU-05',
} as const;

// ---------------------------------------------------------------------------
// Реестр расходов
// ---------------------------------------------------------------------------

export const BASE_EXPENSE_CATEGORIES = [
  { code: 'RENT', name: 'Аренда', sortOrder: 10 },
  { code: 'UTILITIES', name: 'Коммунальные услуги', sortOrder: 20 },
  { code: 'MARKETING', name: 'Маркетинг', sortOrder: 30 },
  { code: 'MAINTENANCE', name: 'Обслуживание', sortOrder: 40 },
  { code: 'MATERIALS', name: 'Материалы', sortOrder: 50 },
  { code: 'OTHER', name: 'Прочие расходы', sortOrder: 60 },
] as const;

export interface ExpenseCategoryView {
  id: string;
  organizationId: string;
  code: string | null;
  name: string;
  isBase: boolean;
  /** Зарплатная статья: ручной ввод только по `expenses.payroll_manual`. */
  isPayroll: boolean;
  status: 'ACTIVE' | 'ARCHIVED';
  sortOrder: number;
}

export interface ExpenseCategoryCreateRequest {
  organizationId?: string;
  name: string;
  isPayroll?: boolean;
}

export interface ExpenseCategoryUpdateRequest {
  name?: string;
  status?: 'ACTIVE' | 'ARCHIVED';
}

export interface ExpenseView {
  id: string;
  organizationId: string;
  branchId: string | null;
  /** null — общесетевой расход (не относится к филиалу, не распределяется без метода). */
  branchName: string | null;
  category: { id: string; name: string; isPayroll: boolean };
  period: string;
  expenseDate: string;
  /** > 0 — расход; < 0 — сторно. */
  amount: string;
  basis: string;
  hasFile: boolean;
  fileName: string | null;
  /** id исходной записи, если это сторно. */
  reversesId: string | null;
  /** id сторно-записи, если эту запись сторнировали. */
  reversedById: string | null;
  isPayroll: boolean;
  author: { id: string; fullName: string } | null;
  createdAt: string;
}

/** Предупреждение контроля дублей ручного ввода зарплаты (ТЗ 2.5.16). */
export interface ExpenseDuplicateWarning {
  code: 'PAYROLL_ALREADY_ACCOUNTED' | 'PAYROLL_MANUAL_EXISTS';
  message: string;
  /** Сумма зарплаты, уже учтённой за месяц (ФОТ проведённого расчёта или ручные записи). */
  accountedAmount: string;
}

export interface ExpenseCreateResult {
  expense: ExpenseView;
  warnings: ExpenseDuplicateWarning[];
}

export interface ExpenseListQuery {
  organizationId?: string;
  branchId?: string;
  /** `none` — только общесетевые. */
  scope?: 'ALL' | 'NETWORK_WIDE';
  categoryId?: string;
  period?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export type ExpenseListResult = Paginated<ExpenseView> & { total: string };

// ---------------------------------------------------------------------------
// Распределение общесетевых расходов (Q-FIN-OPIU-03)
// ---------------------------------------------------------------------------

export type ExpenseAllocationMethod = 'EQUAL' | 'BY_INCOME';

export interface ExpenseAllocationSettingView {
  organizationId: string;
  /** null — метод не утверждён/не выбран: распределения нет. */
  method: ExpenseAllocationMethod | null;
  enabled: boolean;
  updatedAt: string | null;
  note: string;
}

// ---------------------------------------------------------------------------
// ОПиУ
// ---------------------------------------------------------------------------

/**
 * Набор показателей строки. `null` — величина не определена на этом уровне (например, оплаты по
 * направлениям не выводятся: платёж не привязан к услуге) либо недоступна по правам/вопросу.
 */
export interface PnlFigureSet {
  /** Начислено за оказанные услуги: `charges.amount` за месяц (после скидки; ТЗ 2.2.4). */
  charged: string;
  /** Ваучерное финансирование — справочно, в доход не включено (Q-FIN-OPIU-01). */
  voucherFunding: string;
  /** Скидки — справочно: `charged` уже за вычетом скидки, повторно не вычитаются. */
  discounts: string;
  /** Перерасчёты (RECALC_*), по начислениям месяца; уменьшают доход. */
  recalculations: string;
  /** Прочие корректировки (CORRECTION, PRICE_CHANGE, TRIAL_CANCEL, TRIAL_OFFSET); классификация — Q-FIN-OPIU-01. */
  otherAdjustments: string;
  /** Доход после корректировок = charged + recalculations + otherAdjustments. */
  incomeAfterCorrections: string;
  /** Списания долгов — справочно, доход не уменьшают (Q-FIN-OPIU-01). */
  writeOffs: string;
  /** Задолженность по начислениям месяца — справочно. */
  debt: string;
  /** Оплаты месяца (деньги, не доход) — только уровень филиала и выше. */
  paid: string | null;
  /** Возвраты месяца (деньги, не уменьшают доход повторно) — только уровень филиала и выше. */
  refunds: string | null;
  /** Корректировки прошлых периодов, внесённые в этом месяце — справочно, в результат месяца не входят. */
  priorPeriodCorrections: string;
  /** Расходы реестра по филиалу (без зарплатных статей). */
  expensesRegistry: string | null;
  /** Ручной ввод зарплаты (зарплатные статьи реестра). */
  expensesPayrollManual: string | null;
  /** Общесетевые расходы (`branch_id IS NULL`), не распределены. Только итог/организация. */
  expensesNetworkWide: string | null;
  /** ФОТ проведённого расчёта (APPROVED/PAID). Только итог/организация. */
  expensesFot: string | null;
  /** Распределённая доля общесетевых расходов; null — метод не выбран (Q-FIN-OPIU-03). */
  expensesAllocatedNetwork: string | null;
  /** Расходы всего (на уровне филиала — прямые расходы филиала). null — часть данных недоступна. */
  expensesTotal: string | null;
  /** Финансовый результат = доход после корректировок − расходы (см. `resultScope`). */
  financialResult: string | null;
}

export type PnlFigureKey = keyof PnlFigureSet;

/** Три колонки зафиксированного месяца (ТЗ 2.5.16). */
export interface PnlFixationColumns {
  atFixation: PnlFigureSet;
  afterFixation: PnlFigureSet;
  total: PnlFigureSet;
}

export type PnlRowLevel = 'BRANCH' | 'DIRECTION';

export interface PnlRow {
  level: PnlRowLevel;
  /** null — операции без филиала (например, возвраты без привязки к филиалу); видны только в области организации. */
  branchId: string | null;
  branchName: string;
  /** Только для DIRECTION; null — «Без направления» (Q-FIN-OPIU-05). */
  directionId: string | null;
  directionName: string | null;
  /** BRANCH_DIRECT — результат филиала до общесетевых расходов и ФОТ (они не распределены по филиалам). */
  resultScope: 'BRANCH_DIRECT';
  figures: PnlFigureSet;
  fixation: PnlFixationColumns | null;
}

export interface PnlFot {
  /** POSTED — период зарплаты утверждён/выплачен; NOT_POSTED — «Зарплата не проведена»; NO_PERIOD — расчёта нет. */
  status: 'POSTED' | 'NOT_POSTED' | 'NO_PERIOD';
  periodStatus: 'DRAFT' | 'ON_APPROVAL' | 'APPROVED' | 'PAID' | null;
  accrued: string;
  employerTaxes: string;
  total: string;
  approvedAt: string | null;
}

export interface PnlUnavailable {
  field: string;
  /** NOT_APPROVED — методика не утверждена; NO_PERMISSION; SCOPE — нужна область организации; NOT_DERIVABLE. */
  reason: 'NOT_APPROVED' | 'NO_PERMISSION' | 'SCOPE' | 'NOT_DERIVABLE';
  questionId: string | null;
  message: string;
}

export interface PnlWarning {
  code:
    | 'PAYROLL_NOT_POSTED'
    | 'PAYROLL_DOUBLE_ACCOUNTING'
    | 'FINANCE_MONTH_OPEN'
    | 'CLASSIFICATION_NOT_APPROVED'
    | 'NETWORK_EXPENSES_NOT_ALLOCATED';
  message: string;
  questionId: string | null;
}

export interface PnlFixationInfo {
  id: string;
  version: number;
  fixedAt: string;
  fixedBy: { id: string; fullName: string } | null;
  methodologyVersion: string;
  /** Все версии фиксации месяца (новые — позже; прежние не изменяются). */
  versions: { id: string; version: number; fixedAt: string }[];
}

export interface PnlReport {
  organizationId: string;
  organizationName: string;
  month: string;
  basis: 'ACCRUAL';
  methodologyVersion: string;
  generatedAt: string;
  /** 'LIVE' — по текущим данным (+ три колонки для зафиксированного месяца); 'SNAPSHOT' — исходный снимок. */
  mode: 'LIVE' | 'SNAPSHOT';
  scope: { orgLevel: boolean; branchIds: string[] | null };
  rows: PnlRow[];
  totals: PnlFigureSet;
  totalsFixation: PnlFixationColumns | null;
  fot: PnlFot | null;
  fotFixation: { atFixation: PnlFot | null } | null;
  fixation: PnlFixationInfo | null;
  /** Месяц финансового учёта закрыт (`finance_periods`) — отдельное понятие, фиксацию не блокирует. */
  financeMonthClosed: boolean;
  positiveBalances: string | null;
  allocation: {
    method: ExpenseAllocationMethod | null;
    enabled: boolean;
    byBranch: { branchId: string; branchName: string; amount: string }[];
  };
  /** Классификация величин не утверждена: итог «Финансовый результат» предварительный (Q-FIN-OPIU-01). */
  classificationApproved: false;
  /** Колонка «Начислено под вопросом» недоступна (Q-FIN-OPIU-02). */
  unavailable: PnlUnavailable[];
  warnings: PnlWarning[];
}

export interface PnlQuery {
  organizationId?: string;
  branchId?: string;
  month: string;
  /** Версия фиксации для трёх колонок; по умолчанию последняя. */
  version?: number;
}

// ---------------------------------------------------------------------------
// Отчёт по выручке для ОПиУ
// ---------------------------------------------------------------------------

export interface PnlRevenueColumn {
  key: string;
  label: string;
  /** Колонка недоступна: значения null, причина — в `unavailable`. */
  unavailable: boolean;
}

export interface PnlRevenueReport {
  organizationId: string;
  organizationName: string;
  month: string;
  generatedAt: string;
  columns: PnlRevenueColumn[];
  rows: PnlRow[];
  totals: PnlFigureSet;
  totalsFixation: PnlFixationColumns | null;
  fixation: PnlFixationInfo | null;
  unavailable: PnlUnavailable[];
  warnings: PnlWarning[];
}

export const PNL_EXCEL_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ---------------------------------------------------------------------------
// Корректировки и переход к первичным операциям
// ---------------------------------------------------------------------------

export type PnlCorrectionSource =
  'CHARGE_ADJUSTMENT' | 'LATE_CHARGE' | 'EXPENSE' | 'PAYROLL_POSTING';

export interface PnlCorrectionItem {
  source: PnlCorrectionSource;
  sourceId: string;
  number: string | null;
  /** AdjustmentKind для корректировок начислений; иначе null. */
  kind: string | null;
  childId: string | null;
  childCode: string | null;
  childName: string | null;
  branchId: string | null;
  branchName: string | null;
  /** Месяц, к которому относится операция (источник), `YYYY-MM-01`. */
  sourceMonth: string;
  /** Месяц внесения (в зоне сети), `YYYY-MM-01`. */
  enteredMonth: string;
  enteredAt: string;
  /** Сумма операции со знаком влияния на результат: начисление +, корректировка по знаку операции, расход −. */
  amount: string;
  /** false — операция показана справочно и в результат не входит (списание долга, Q-FIN-OPIU-01). */
  affectsResult: boolean;
  reason: string | null;
  author: { id: string; fullName: string } | null;
  /** Основание-файл: у корректировок начислений поля файла нет (Q-FIN-OPIU-04); у расходов — файл реестра. */
  hasBasisFile: boolean;
}

export type PnlCorrectionsMode = 'ENTERED_IN_MONTH' | 'AFTER_FIXATION';

export interface PnlCorrectionsResult extends Paginated<PnlCorrectionItem> {
  mode: PnlCorrectionsMode;
  totalAmount: string;
  /** Для AFTER_FIXATION — фиксация, относительно которой считаются корректировки. */
  fixation: PnlFixationInfo | null;
  /** Ограничения: файл-основание у корректировок начислений не хранится (Q-FIN-OPIU-04). */
  limitations: string[];
}

export type PnlDrillMetric =
  | 'CHARGED'
  | 'VOUCHER_FUNDING'
  | 'DISCOUNTS'
  | 'RECALCULATIONS'
  | 'OTHER_ADJUSTMENTS'
  | 'WRITE_OFFS'
  | 'DEBT'
  | 'PAID'
  | 'REFUNDS'
  | 'PRIOR_PERIOD'
  | 'EXPENSES_REGISTRY'
  | 'EXPENSES_PAYROLL_MANUAL'
  | 'EXPENSES_NETWORK_WIDE'
  | 'FOT';

export interface PnlDrillQuery {
  organizationId?: string;
  branchId?: string;
  month: string;
  metric: PnlDrillMetric;
  /** Только для метрик начислений: направление; `none` — без направления. */
  directionId?: string;
  page?: number;
  pageSize?: number;
}

export interface PnlDrillItem {
  /** Тип первичной операции для перехода в её карточку. */
  entity: 'CHARGE' | 'CHARGE_ADJUSTMENT' | 'PAYMENT' | 'REFUND' | 'EXPENSE' | 'PAYROLL_STATEMENT';
  id: string;
  number: string | null;
  date: string;
  branchId: string | null;
  branchName: string | null;
  childId: string | null;
  childCode: string | null;
  childName: string | null;
  employeeId: string | null;
  label: string;
  amount: string;
}

export interface PnlDrillResult extends Paginated<PnlDrillItem> {
  metric: PnlDrillMetric;
  /** Сумма всех записей выборки (не страницы) — равна значению ячейки отчёта. */
  totalAmount: string;
}

// ---------------------------------------------------------------------------
// Фиксация
// ---------------------------------------------------------------------------

export interface PnlFixRequest {
  organizationId?: string;
  month: string;
  /** Ключ повтора: повторная отправка возвращает ту же фиксацию. */
  requestKey: string;
}

export interface PnlFixationView extends PnlFixationInfo {
  organizationId: string;
  month: string;
  /** Предупреждения на момент фиксации (например, месяц финансов ещё открыт — фиксацию не блокирует). */
  warnings: PnlWarning[];
}
