/**
 * Контракты «Расчёт зарплаты» (ТЗ 2.3.10–2.3.17; docs/employees-payroll-delta.md §3.4, §5; фаза B8).
 * Только безопасные типы и константы. Деньги и проценты — десятичные строки (никаких float).
 * Суммы скрываются сервером (`null`), если у пользователя нет права `payroll.read` / собственной ведомости.
 */
import type { Paginated } from './api.js';
import type { KpiCode, PayType, PayrollItemKind } from './payroll.js';
import type { PayoutStatus } from './payroll-payouts.js';

export const PAYROLL_PERIOD_STATUSES = ['DRAFT', 'ON_APPROVAL', 'APPROVED', 'PAID'] as const;
export type PayrollPeriodStatus = (typeof PAYROLL_PERIOD_STATUSES)[number];
export const PAYROLL_PERIOD_STATUS_LABELS: Record<PayrollPeriodStatus, string> = {
  DRAFT: 'Черновик',
  ON_APPROVAL: 'На утверждении',
  APPROVED: 'Утверждён',
  PAID: 'Выплачен',
};

export const PAYROLL_RUN_STATUSES = ['RUNNING', 'DONE', 'FAILED', 'SUPERSEDED'] as const;
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];

export const PAYROLL_LINE_BLOCKS = [
  'MAIN_GROUPS',
  'INDIVIDUAL',
  'ADDITIONAL',
  'STAGING',
  'SUBSTITUTION_EARNED',
  'SUBSTITUTION_LOST',
  'SALARY',
  'KPI_BONUS',
  'PERCENT_BONUS',
  'VOUCHER_BONUS',
  'EXTRA_PAY',
  'DEDUCTION',
  'TAX',
  'PRIOR_PERIOD',
  'CORRECTION',
] as const;
export type PayrollLineBlock = (typeof PAYROLL_LINE_BLOCKS)[number];
export const PAYROLL_LINE_BLOCK_LABELS: Record<PayrollLineBlock, string> = {
  MAIN_GROUPS: 'Основные группы',
  INDIVIDUAL: 'Индивидуальные занятия',
  ADDITIONAL: 'Дополнительные занятия',
  STAGING: 'Постановки',
  SUBSTITUTION_EARNED: 'Замены: начислено замещающему',
  SUBSTITUTION_LOST: 'Замены: не получено заменяемым',
  SALARY: 'Оклад',
  KPI_BONUS: 'Премия по KPI',
  PERCENT_BONUS: 'Процентная премия',
  VOUCHER_BONUS: 'Бонус за ваучерных детей',
  EXTRA_PAY: 'Доплаты',
  DEDUCTION: 'Удержания',
  TAX: 'Налоги и отчисления',
  PRIOR_PERIOD: 'Поступления прошлых периодов',
  CORRECTION: 'Корректировки',
};

export const PAYROLL_LINE_STATUSES = [
  'OK',
  'RATE_MISSING',
  'RATE_MODE_UNSUPPORTED',
  'SALARY_MISSING',
  'NO_PAY_TERMS',
  'RULE_NOT_APPROVED',
  'METHOD_NOT_APPROVED',
  'NO_DATA',
  'EXCLUDED',
  'CORRECTED',
] as const;
export type PayrollLineStatus = (typeof PAYROLL_LINE_STATUSES)[number];
export const PAYROLL_LINE_STATUS_LABELS: Record<PayrollLineStatus, string> = {
  OK: 'Рассчитано',
  RATE_MISSING: 'Ставка не задана',
  RATE_MODE_UNSUPPORTED: 'Способ ставки не поддержан расчётом',
  SALARY_MISSING: 'Оклад не задан',
  NO_PAY_TERMS: 'Нет условий оплаты',
  RULE_NOT_APPROVED: 'Правило не утверждено',
  METHOD_NOT_APPROVED: 'Методика не утверждена',
  NO_DATA: 'Нет данных',
  EXCLUDED: 'Не участвует',
  CORRECTED: 'Закрыто корректировкой',
};
/** Статусы, блокирующие утверждение периода, пока строка не исправлена настройками или корректировкой. */
export const PAYROLL_BLOCKING_LINE_STATUSES: readonly PayrollLineStatus[] = [
  'RATE_MISSING',
  'RATE_MODE_UNSUPPORTED',
  'SALARY_MISSING',
  'NO_PAY_TERMS',
];

export interface PayrollWarning {
  code: string;
  severity: 'BLOCKING' | 'INFO';
  employeeId?: string | null;
  coachId?: string | null;
  /** Текст без денежных сумм (суммы — только в `params` и только при payroll.read). */
  message: string;
  /**
   * Структурированные параметры предупреждения. Для `CORRECTION_STALE` — `lineKey`, `oldValue`, `newValue`
   * (денежные строки); без payroll.read денежные параметры не возвращаются.
   */
  params?: Record<string, string>;
}

export interface PayrollPeriodEventView {
  id: string;
  action: string;
  fromStatus: PayrollPeriodStatus | null;
  toStatus: PayrollPeriodStatus | null;
  runId: string | null;
  reason: string | null;
  authorId: string;
  authorName: string | null;
  createdAt: string;
}

export interface PayrollRunView {
  id: string;
  month: string;
  status: PayrollRunStatus;
  cutoffAt: string;
  startedAt: string;
  finishedAt: string | null;
  startedById: string;
  inputDigest: string | null;
  statementsCount: number;
  unresolvedCount: number;
  warnings: PayrollWarning[];
  /** Повтор того же `requestKey` или расчёт без изменений: новый запуск не создан. */
  reused: boolean;
}

export interface PayrollTotals {
  accrued: string;
  taxes: string;
  net: string;
}

export interface PayrollPeriodView {
  /** null — период ещё не создан (расчёт не запускался). */
  id: string | null;
  organizationId: string;
  month: string;
  status: PayrollPeriodStatus;
  currentRunId: string | null;
  currentRun: PayrollRunView | null;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedById: string | null;
  paidAt: string | null;
  statementsCount: number;
  unresolvedCount: number;
  /** Можно ли передать на утверждение / утвердить (нет блокирующих строк и предупреждений). */
  canSubmit: boolean;
  /** null — нет права читать суммы. */
  totals: PayrollTotals | null;
  /**
   * Число ведомостей актуального расчёта по статусам выплаты (ТЗ 2.3.16; без сумм — видно и без payroll.read).
   * null — период не утверждён (статусы выплат не определены).
   */
  payoutCounts: Record<PayoutStatus, number> | null;
  history: PayrollPeriodEventView[];
}

export interface PayrollStatementListItem {
  id: string;
  employeeId: string;
  employeeName: string;
  personnelNumber: string;
  positionName: string | null;
  departmentName: string | null;
  branchId: string | null;
  branchName: string | null;
  payType: PayType | null;
  unresolvedCount: number;
  hasComment: boolean;
  /** Суммы: null без права payroll.read. */
  accrued: string | null;
  taxes: string | null;
  net: string | null;
  expectedIfAllPaid: string | null;
  actualBasis: string | null;
  difference: string | null;
  /** Статус выплаты (ТЗ 2.3.16); суммы выплат — null без права payroll.read. Для неутверждённого периода — null. */
  payoutStatus: PayoutStatus | null;
  paid: string | null;
  remaining: string | null;
  /**
   * Группы тренера в месяце (история назначений B6; null — сотрудник не тренер). Без сумм — видны и без payroll.read.
   */
  groups: PayrollStatementGroupRef[] | null;
  /**
   * «Долг учеников» (ТЗ 2.3.16): Σ по начислениям месяца max(доля тренера в начислении − доля в поступивших
   * оплатах, 0) на срез расчёта; заморожен в снимке ведомости. null — не тренер «% от оплат», расчёт выполнен
   * до появления поля или нет payroll.read.
   */
  studentDebt: string | null;
  /** Начислено по видам занятий (строки тренера); null — нет строк тренера или нет payroll.read. */
  byLessonKind: PayrollStatementLessonKindAmount[] | null;
  /** Показатели KPI (только тип оплаты PIECE_KPI, иначе null); сумма премии — null без payroll.read. */
  kpi: PayrollStatementKpiItem[] | null;
}

export interface PayrollStatementGroupRef {
  id: string;
  name: string;
}

/** Блоки строк тренера, по которым строится разбивка «по видам занятий». */
export const PAYROLL_LESSON_KIND_BLOCKS = [
  'MAIN_GROUPS',
  'INDIVIDUAL',
  'ADDITIONAL',
  'STAGING',
  'SUBSTITUTION_EARNED',
  'PRIOR_PERIOD',
] as const satisfies readonly PayrollLineBlock[];
export type PayrollLessonKindBlock = (typeof PAYROLL_LESSON_KIND_BLOCKS)[number];

export interface PayrollStatementLessonKindAmount {
  kind: PayrollLessonKindBlock;
  /** Σ строк блока; null, если хотя бы одна строка блока без суммы (ставка не задана). */
  amount: string | null;
}

export interface PayrollStatementKpiItem {
  kind: KpiCode;
  /** План/факт — десятичные строки (4 знака), как в строке расчёта. */
  plan: string | null;
  fact: string | null;
  status: PayrollLineStatus;
  amount: string | null;
}

export interface PayrollStatementListResponse extends Paginated<PayrollStatementListItem> {
  periodStatus: PayrollPeriodStatus;
  totals: PayrollTotals | null;
}

export interface PayrollBasisItemView {
  id: string;
  allocationId: string | null;
  substitutionId: string | null;
  chargeId: string | null;
  childId: string | null;
  childName: string | null;
  chargePeriod: string | null;
  attributedAmount: string;
  ratePercent: string | null;
  earnedTotal: string;
  priorIncluded: string;
  earnedAmount: string;
  deferredAmount: string;
}

export interface PayrollStatementLineView {
  id: string;
  lineKey: string;
  block: PayrollLineBlock;
  label: string;
  /** null — сумма не определена (в итог не входит). */
  amount: string | null;
  quantity: string | null;
  ratePercent: string | null;
  status: PayrollLineStatus;
  note: string | null;
  /** Входы расчёта строки (без персональных данных). */
  basis: Record<string, unknown>;
  basisItems: PayrollBasisItemView[];
}

export interface PayrollCorrectionView {
  id: string;
  statementId: string;
  lineKey: string;
  sourceMonth: string;
  targetMonth: string;
  field: string;
  oldValue: string;
  newValue: string;
  delta: string;
  reason: string;
  authorId: string;
  authorName: string | null;
  createdAt: string;
}

export interface PayrollOneOffView {
  id: string;
  employeeId: string;
  employeeName: string | null;
  month: string;
  kind: PayrollItemKind;
  itemTypeId: string | null;
  itemTypeName: string | null;
  amount: string;
  reason: string;
  authorId: string;
  authorName: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface PayrollCommentView {
  id: string;
  text: string;
  authorId: string;
  authorName: string | null;
  createdAt: string;
  statementId: string | null;
}

export interface PayrollStatementDetail {
  /**
   * `FULL` — карточка руководителя/бухгалтера (payroll.read); `OWN` — собственная ведомость сотрудника:
   * безопасная проекция как в расчётном листе (basis — только безопасные ключи, basisItems/snapshot/
   * корректировки/разовые пустые, у комментариев нет authorId).
   */
  projection?: 'FULL' | 'OWN';
  id: string;
  runId: string;
  periodStatus: PayrollPeriodStatus;
  /** Ведомость принадлежит актуальному запуску периода (не заменена перезапуском). */
  isCurrent: boolean;
  month: string;
  employeeId: string;
  employeeName: string;
  personnelNumber: string;
  positionName: string | null;
  departmentName: string | null;
  payType: PayType | null;
  accrued: string;
  taxes: string;
  net: string;
  expectedIfAllPaid: string;
  actualBasis: string;
  difference: string;
  unresolvedCount: number;
  /** Выплаты (B9): null, пока период не утверждён. */
  payoutStatus: PayoutStatus | null;
  paid: string | null;
  remaining: string | null;
  lines: PayrollStatementLineView[];
  /** Снимок входов расчёта (условия, ставки, налоговые правила, KPI, предупреждения). */
  snapshot: Record<string, unknown>;
  corrections: PayrollCorrectionView[];
  oneOffItems: PayrollOneOffView[];
  comments: PayrollCommentView[];
  /** Информация для итогового блока «Итого начислено → Налоги → К выплате»; статусы выплат — B9. */
  notes: string[];
}

export const PAYROLL_RUN_AUDIT_ACTIONS = {
  PERIOD_CREATED: 'payroll.period_created',
  RUN_CREATED: 'payroll.run_created',
  PERIOD_SUBMITTED: 'payroll.period_submitted',
  PERIOD_APPROVED: 'payroll.period_approved',
  PERIOD_RETURNED: 'payroll.period_returned',
  ONE_OFF_CREATED: 'payroll.one_off_created',
  ONE_OFF_CANCELLED: 'payroll.one_off_cancelled',
  CORRECTION_CREATED: 'payroll.correction_created',
  COMMENT_CREATED: 'payroll.comment_created',
  PERIOD_PAID: 'payroll.period_paid',
} as const;

/** Подпись KPI для строк ведомости. */
export type PayrollKpiLineKey = `KPI:${KpiCode}`;
