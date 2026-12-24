/**
 * Контракты «Настройки зарплаты» (ТЗ 2.3.10–2.3.15; docs/employees-payroll-delta.md §3.3, фаза B5).
 * Только безопасные типы и константы. Деньги и проценты — десятичные строки (никаких float).
 * Числовых значений ставок, окладов, налогов по умолчанию нет (Q-PAY-01, Q-PAY-06): всё задаётся в настройках.
 */

/** Тип оплаты (ТЗ 2.3.12, фильтр «Все типы оплаты»). */
export const PAY_TYPES = ['PIECE_KPI', 'FIXED', 'PERCENT_OF_PAYMENTS'] as const;
export type PayType = (typeof PAY_TYPES)[number];
export const PAY_TYPE_LABELS: Record<PayType, string> = {
  PIECE_KPI: 'Сдельная (KPI)',
  FIXED: 'Фиксированная',
  PERCENT_OF_PAYMENTS: '% от оплаты за занятия',
};

/** Виды занятий/блоков, по которым задаётся ставка тренера (ТЗ 2.3.11, блоки расчёта). */
export const RATE_LESSON_KINDS = [
  'MAIN_GROUPS',
  'INDIVIDUAL',
  'ADDITIONAL',
  'STAGING',
  'SUBSTITUTION',
  'EXTRA_PAY',
  'BONUS',
  'DEDUCTION',
  'TAX',
] as const;
export type RateLessonKind = (typeof RATE_LESSON_KINDS)[number];
export const RATE_LESSON_KIND_LABELS: Record<RateLessonKind, string> = {
  MAIN_GROUPS: 'Основные группы',
  INDIVIDUAL: 'Индивидуальные занятия',
  ADDITIONAL: 'Дополнительные занятия',
  STAGING: 'Постановки',
  SUBSTITUTION: 'Замены',
  EXTRA_PAY: 'Доплаты',
  BONUS: 'Бонусы',
  DEDUCTION: 'Удержания',
  TAX: 'Налоги и отчисления',
};

/** Форма ставки: процент от базы или фиксированная сумма (какую форму применять — решает пользователь, Q-PAY-01). */
export const RATE_MODES = ['PERCENT', 'FIXED_AMOUNT'] as const;
export type RateMode = (typeof RATE_MODES)[number];
export const RATE_MODE_LABELS: Record<RateMode, string> = {
  PERCENT: 'Процент',
  FIXED_AMOUNT: 'Фиксированная сумма',
};

/** «Оклад к вычету» (ТЗ 2.3.15): только хранение, формула налога не реализована (Q-PAY-05/06). */
export const SALARY_FOR_TAX_MODES = ['NONE', 'FIXED', 'PERCENT'] as const;
export type SalaryForTaxMode = (typeof SALARY_FOR_TAX_MODES)[number];

export const PAYROLL_ITEM_KINDS = ['BONUS', 'DEDUCTION'] as const;
/**
 * З4 (Доработки 17.12.2026): вид ручной корректировки зарплаты «Корректировка ваучера за месяц». Расчёт по
 * ожидаемому ваучеру НЕ ведётся — сумму вводит сотрудник вручную (разовая доплата/удержание этого вида).
 */
export const VOUCHER_ADJUSTMENT_ITEM_TYPE_NAME = 'Корректировка ваучера за месяц';
export type PayrollItemKind = (typeof PAYROLL_ITEM_KINDS)[number];
export const PAYROLL_ITEM_KIND_LABELS: Record<PayrollItemKind, string> = {
  BONUS: 'Бонус',
  DEDUCTION: 'Удержание',
};

export const PAYROLL_VALUE_MODES = ['NONE', 'FIXED', 'PERCENT'] as const;
export type PayrollValueMode = (typeof PAYROLL_VALUE_MODES)[number];

/** База, к которой относится значение (ссылка; формулы расчёта в B8 и не утверждены, Q-PAY-06). */
export const PAYROLL_BASE_REFS = ['SALARY', 'SALARY_FOR_TAX', 'TOTAL_ACCRUED'] as const;
export type PayrollBaseRef = (typeof PAYROLL_BASE_REFS)[number];
export const PAYROLL_BASE_REF_LABELS: Record<PayrollBaseRef, string> = {
  SALARY: 'Оклад',
  SALARY_FOR_TAX: 'Оклад к вычету',
  TOTAL_ACCRUED: 'Общая сумма начисления',
};

export const TAX_PAYERS = ['EMPLOYEE', 'EMPLOYER'] as const;
export type TaxPayer = (typeof TAX_PAYERS)[number];

/** 5 KPI администратора (ТЗ 2.3.13). */
export const KPI_CODES = [
  'RETENTION',
  'RENEWAL',
  'TIMELY_PAYMENT',
  'RETURNING_CLIENTS',
  'TASKS',
] as const;
export type KpiCode = (typeof KPI_CODES)[number];
export const KPI_LABELS: Record<KpiCode, string> = {
  RETENTION: 'Удержание',
  RENEWAL: 'Продление',
  TIMELY_PAYMENT: 'Своевременная оплата',
  RETURNING_CLIENTS: 'Возврат клиентов',
  TASKS: 'Выполнение задач',
};

/** Сумма весов включённых KPI (ТЗ 2.3.13). */
export const KPI_WEIGHT_TOTAL = '100';

export const PAYROLL_AUDIT_ACTIONS = {
  PAY_TERM_CREATED: 'payroll.pay_term_created',
  RATE_CREATED: 'payroll.rate_created',
  ITEM_TYPE_CREATED: 'payroll.item_type_created',
  ITEM_TYPE_UPDATED: 'payroll.item_type_updated',
  ITEM_TYPE_APPROVAL: 'payroll.item_type_approval_changed',
  TAX_RULE_CREATED: 'payroll.tax_rule_created',
  TAX_RULE_UPDATED: 'payroll.tax_rule_updated',
  TAX_RULE_VERSION_CREATED: 'payroll.tax_rule_version_created',
  TAX_RULE_APPROVAL: 'payroll.tax_rule_approval_changed',
  TEMPLATE_CREATED: 'payroll.motivation_template_created',
  TEMPLATE_UPDATED: 'payroll.motivation_template_updated',
  TEMPLATE_VERSION_CREATED: 'payroll.motivation_template_version_created',
  KPI_PLAN_SET: 'payroll.kpi_plan_set',
} as const;

// --------------------------------------------------------------------------- виды

export interface KpiOverrideView {
  enabled?: boolean;
  plan?: string;
  weightPercent?: string;
  fund?: string;
}

export interface PayTermView {
  id: string;
  organizationId: string;
  employeeId: string;
  payType: PayType;
  /** Оклад (FIXED — обязателен; PIECE_KPI — индивидуальное переопределение оклада шаблона). */
  baseSalary: string | null;
  salaryForTaxMode: SalaryForTaxMode;
  /** Для FIXED — сумма, для PERCENT — процент; иначе null. */
  salaryForTaxValue: string | null;
  motivationTemplateId: string | null;
  plannedWorkHours: string | null;
  percentBonusRate: string | null;
  voucherChildBonus: string | null;
  kpiOverrides: Partial<Record<KpiCode, KpiOverrideView>>;
  validFrom: string;
  validTo: string | null;
  reason: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface PayTermListItem {
  employeeId: string;
  personnelNumber: string;
  fullName: string;
  employeeStatus: string;
  positionId: string | null;
  positionName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  current: PayTermView | null;
}

export interface CoachRateView {
  id: string;
  organizationId: string;
  employeeId: string | null;
  positionId: string | null;
  lessonKind: RateLessonKind;
  rateMode: RateMode;
  /** Для PERCENT. */
  percentValue: string | null;
  /** Для FIXED_AMOUNT. */
  amountValue: string | null;
  validFrom: string;
  validTo: string | null;
  reason: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface EffectiveRateView {
  lessonKind: RateLessonKind;
  /** null — ставка не задана («Ставка не задана», Q-PAY-01), а не 0. */
  rate: CoachRateView | null;
  source: 'PERSONAL' | 'POSITION' | null;
}

export interface PayrollItemTypeView {
  id: string;
  organizationId: string;
  kind: PayrollItemKind;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  valueMode: PayrollValueMode;
  amountValue: string | null;
  percentValue: string | null;
  baseRef: PayrollBaseRef | null;
  /** «Не утверждено» — расчёт (B8) не применяет автоматически (Q-PAY-06). */
  approved: boolean;
  approvedAt: string | null;
  approvedById: string | null;
}

export interface TaxRuleVersionView {
  id: string;
  ruleId: string;
  baseRef: PayrollBaseRef;
  valueMode: Exclude<PayrollValueMode, 'NONE'>;
  amountValue: string | null;
  percentValue: string | null;
  payer: TaxPayer;
  validFrom: string;
  validTo: string | null;
  approved: boolean;
  approvedAt: string | null;
  approvedById: string | null;
  reason: string | null;
  createdAt: string;
}

export interface TaxRuleView {
  id: string;
  organizationId: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  versions: TaxRuleVersionView[];
}

export interface KpiSettingView {
  kpi: KpiCode;
  enabled: boolean;
  plan: string;
  weightPercent: string;
  fund: string;
}

export interface MotivationTemplateVersionView {
  id: string;
  templateId: string;
  versionNo: number;
  validFrom: string;
  validTo: string | null;
  baseSalary: string;
  plannedWorkHours: string | null;
  percentBonusRate: string;
  voucherChildBonus: string;
  salaryForTaxMode: SalaryForTaxMode;
  salaryForTaxValue: string | null;
  kpi: KpiSettingView[];
  reason: string | null;
  createdById: string | null;
  createdAt: string;
}

export interface MotivationTemplateView {
  id: string;
  organizationId: string;
  name: string;
  positionId: string | null;
  roleCode: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  versions: MotivationTemplateVersionView[];
}

export interface KpiPlanView {
  id: string;
  employeeId: string;
  period: string;
  kpi: KpiCode;
  plan: string;
}

// ------------------------------------------------------------------ предпросмотр

export interface KpiPreviewComponent {
  kpi: KpiCode;
  status: 'INCLUDED' | 'EXCLUDED_DISABLED' | 'EXCLUDED_ZERO_PLAN';
  plan: string;
  fact: string;
  weightPercent: string;
  fund: string;
  /** min(факт/план, 1), 6 знаков; null — показатель не участвует. */
  achievement: string | null;
  bonus: string;
}

export interface MotivationPreview {
  /** Явно переданные исходные показатели (факты берутся из B7/B8, здесь — только введённые). */
  inputs: {
    mainServicePayments: string;
    refunds: string;
    voucherChildren: number;
  };
  salary: string;
  kpi: KpiPreviewComponent[];
  kpiBonusTotal: string;
  percentBonus: { rate: string; base: string; bonus: string };
  /** Трактовка параметра «бонус за ваучерных детей» — сумма за одного ребёнка (Q-PAY-08, не утверждено). */
  voucherBonus: { perChild: string; children: number; bonus: string };
  /** Оклад + KPI + процентная премия + ваучерный бонус. Разовые, удержания и налоги — в расчёте периода (B8). */
  subtotal: string;
  salaryForTax: { mode: SalaryForTaxMode; value: string | null };
  notes: string[];
}
