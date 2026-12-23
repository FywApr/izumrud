import type { ReportDrillRequest } from './analytics-catalog.js';

/**
 * Контракты управленческой панели KPI (ТЗ 2.5.2–2.5.7, этап 7, пакет D).
 * Деньги и проценты — строки (Decimal), количества — строки целых (единый формат карточки).
 * Показатель с неутверждённой методикой возвращается со статусом `METHODOLOGY_PENDING`, идентификатором
 * вопроса и БЕЗ числа (CLAUDE.md п. 1; docs/open-questions.md «Этап 7»).
 */

export type KpiStatus = 'OK' | 'NO_DATA' | 'METHODOLOGY_PENDING' | 'NO_ACCESS' | 'NOT_CONNECTED';
export type KpiUnit = 'COUNT' | 'PERCENT' | 'MONEY_KZT';

/** Откуда определение: ТЗ, уже существующее правило кода (с источником) или не утверждено. */
export type KpiMethodologyBasis = 'TZ' | 'EXISTING_DEFINITION' | 'PENDING';

export interface KpiMethodology {
  /** Стабильный идентификатор методики (например `RETENTION_TZ_2_4_3`). */
  id: string;
  text: string;
  basis: KpiMethodologyBasis;
  /** Открытый вопрос (docs/open-questions.md), если методика не утверждена или утверждена не полностью. */
  questionId: string | null;
}

export interface KpiPeriod {
  from: string;
  to: string;
}

/** Цель перехода к первичным записям (drill-down). */
export type KpiDrillTarget =
  | {
      /** `POST /reports/drill` (право analytics.reports.read) — детализация каталога (итог = значение карточки). */
      kind: 'REPORT_DRILL';
      endpoint: '/reports/drill';
      request: ReportDrillRequest;
    }
  | {
      /** `GET /analytics/dashboard/drill/:card` — список детей (без ПДн: код, филиал, признаки). */
      kind: 'LIST';
      endpoint: string;
      params: Record<string, string>;
    };

export interface KpiDrill {
  label: string;
  target: KpiDrillTarget;
}

export interface KpiComponent {
  key: string;
  label: string;
  value: string | null;
}

export interface KpiPrevious {
  period: KpiPeriod;
  status: KpiStatus;
  value: string | null;
}

export interface KpiCard {
  code: string;
  label: string;
  status: KpiStatus;
  /** Число строкой; `null` при любом статусе, кроме `OK`. */
  value: string | null;
  unit: KpiUnit;
  period: KpiPeriod;
  /** Значение за предыдущий период той же длины; `null` — не применимо. */
  previous: KpiPrevious | null;
  /** value − previous.value (для процентов — в п.п.); `null`, если одно из значений отсутствует. */
  delta: string | null;
  /** Числитель/знаменатель и т. п. */
  components: KpiComponent[];
  source: string;
  methodology: KpiMethodology;
  /** Причина отсутствия числа (нет доступа, нет данных, методика не утверждена). */
  reason: string | null;
  drills: KpiDrill[];
}

export interface KpiDashboard {
  organizationId: string;
  branchId: string | null;
  period: KpiPeriod;
  previousPeriod: KpiPeriod;
  cards: KpiCard[];
  notes: string[];
  computedAt: string;
}

/** Ячейка таблицы: число либо причина его отсутствия. */
export interface KpiCell {
  status: KpiStatus;
  value: string | null;
  reason: string | null;
  questionId: string | null;
}

export interface KpiBranchRow {
  branchId: string;
  name: string;
  /** Переход в аналитику филиала: `GET /analytics/branches/:id`. */
  analyticsPath: string;
  children: KpiCell;
  groups: KpiCell;
  avgLoad: KpiCell;
  mainServicesTurnover: KpiCell;
  renewal: KpiCell;
  retention: KpiCell;
  attendance: KpiCell;
  debt: KpiCell;
}

export interface KpiBranchTable {
  organizationId: string;
  period: KpiPeriod;
  rows: KpiBranchRow[];
  notes: string[];
}

export interface KpiGroupRow {
  groupId: string;
  name: string;
  coach: { id: string; fullName: string };
  branch: { id: string; name: string };
  /** Действующие записи (услуги) в группе — как `CapacityService` (заполнение групп). */
  children: KpiCell;
  limit: KpiCell;
  peakLoad: KpiCell;
  avgAttendance: KpiCell;
  renewal: KpiCell;
  turnover: KpiCell;
  freePlaces: KpiCell;
}

export interface KpiGroupTable {
  organizationId: string;
  branchId: string | null;
  period: KpiPeriod;
  rows: KpiGroupRow[];
  page: number;
  pageSize: number;
  total: number;
}

// ---------------------------------------------------------------------------------------------
// Финансовый блок (ТЗ 2.5.4): четыре показателя раздельно, остатки — отдельно, ФОТ
// ---------------------------------------------------------------------------------------------

export interface KpiFotMonth {
  month: string;
  accrued: string;
  net: string;
}

export interface KpiFotRole {
  category: EmployeeCategory;
  label: string;
  accrued: string;
  net: string;
  employees: number;
}

export interface KpiFotBlock {
  status: KpiStatus;
  reason: string | null;
  /** ФОТ общий = Σ «начислено» утверждённых и выплаченных ведомостей. */
  accrued: string | null;
  /** К выплате = Σ «к выплате» (после налогов). */
  net: string | null;
  /** Выплачено = Σ выплат по этим ведомостям (за вычетом отмен). */
  paidOut: string | null;
  /** Невыплачено = Σ max(к выплате − выплачено, 0) по ведомостям с «к выплате» > 0 (`derivePayout`). */
  unpaid: string | null;
  withheld: KpiCell;
  fotToTurnover: KpiCell;
  byBranch: KpiCell;
  byRole: KpiFotRole[];
  byMonth: KpiFotMonth[];
  source: string;
  methodology: KpiMethodology;
}

export interface KpiFinanceBlock {
  organizationId: string;
  branchId: string | null;
  period: KpiPeriod;
  /** Начислено / оплачено / задолженность — отдельные карточки (не смешиваются). */
  charged: KpiCard;
  paid: KpiCard;
  turnover: KpiCard;
  debt: KpiCard;
  /** Положительные остатки лицевых счетов — обязательства школы, НЕ выручка. */
  positiveBalances: KpiCard;
  fot: KpiFotBlock;
  notes: string[];
}

// ---------------------------------------------------------------------------------------------
// Мощность (ТЗ 2.5.5): рейтинги и рекомендации
// ---------------------------------------------------------------------------------------------

export interface FreeWindow {
  hallId: string;
  hallName: string;
  /** 1 = понедельник … 7 = воскресенье. */
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  minutes: number;
}

export interface CapacityRankingRow {
  branchId: string;
  name: string;
  /** Часы залов: `null`, если график доступности не задан ни для одного зала. */
  availableHours: number | null;
  occupiedHours: number;
  freeHours: number | null;
  /** Загрузка залов, % (одна цифра после запятой) — расчёт `CapacityService`. */
  loadPercent: string | null;
  groupCapacity: number;
  groupEnrollments: number;
  freePlaces: number;
  hallsWithoutSchedule: string[];
  analyticsPath: string;
}

export type CapacityRecommendationCode =
  'FREE_HALL_WINDOW' | 'HALL_SCHEDULE_MISSING' | 'GROUP_FREE_PLACES' | 'GROUP_OVER_LIMIT';

export interface CapacityRecommendation {
  code: CapacityRecommendationCode;
  branchId: string;
  /** Факт, из которого выведена рекомендация (всегда измеримый). */
  fact: string;
  hallId: string | null;
  groupId: string | null;
  window: FreeWindow | null;
  value: number | null;
}

export interface CapacityRanking {
  organizationId: string;
  period: KpiPeriod;
  /** «Филиалы с наибольшим резервом мощности»: по свободным часам залов (убыв.), затем по свободным местам. */
  largestReserve: CapacityRankingRow[];
  /**
   * «Филиалы, где некуда расти без нового зала/времени»: порядок по загрузке залов (убыв.).
   * Порог «некуда расти» не утверждён (Q-AN-06): без `loadThresholdPercent` флаги не выставляются.
   */
  limitedByHallsOrTime: Array<CapacityRankingRow & { atOrAboveThreshold: boolean | null }>;
  thresholdStatus: KpiStatus;
  thresholdQuestionId: 'Q-AN-06';
  loadThresholdPercent: string | null;
  /** Филиалы без графика доступности залов: загрузка не измерима, в рейтинги не входят. */
  noData: Array<{ branchId: string; name: string; reason: string }>;
  recommendations: CapacityRecommendation[];
  rules: string[];
}

export interface KpiBranchAnalytics {
  organizationId: string;
  branch: { id: string; name: string };
  dashboard: KpiDashboard;
  capacity: CapacityRankingRow | null;
  groups: KpiGroupTable;
  recommendations: CapacityRecommendation[];
}

// ---------------------------------------------------------------------------------------------
// Сотрудники (ТЗ 2.5.6)
// ---------------------------------------------------------------------------------------------

export const EMPLOYEE_CATEGORIES = ['COACH', 'ADMINISTRATOR', 'MOP', 'OTHER'] as const;
export type EmployeeCategory = (typeof EMPLOYEE_CATEGORIES)[number];
export const EMPLOYEE_CATEGORY_LABELS: Record<EmployeeCategory, string> = {
  COACH: 'Тренеры',
  ADMINISTRATOR: 'Администраторы',
  MOP: 'МОПы',
  OTHER: 'Другие',
};

export interface EmployeeAnalyticsRow {
  employeeId: string;
  personnelNumber: string;
  fullName: string;
  /** Основное назначение на конец периода. */
  branch: { id: string; name: string } | null;
  position: string | null;
  status: string;
  /** Тренеры/администраторы: показатели 2.4.3 и посещаемость из существующих сервисов. */
  renewal: KpiCell;
  retention: KpiCell;
  attendance: KpiCell;
  /** МОПы: первые продажи (классификация FIRST_SALE, ТЗ 2.1.10) за период по `sold_by`. */
  firstSales: KpiCell;
  /** ФОТ: только с `analytics.fot.read` + `payroll.read` организации. */
  payrollAccrued: KpiCell;
}

export interface EmployeeCategoryTab {
  category: EmployeeCategory;
  label: string;
  headcount: number;
  /** Рядом с отчётом администраторов: продление/удержание — из `/analytics/client-work` (ADR-055, без второго экрана). */
  rows: EmployeeAnalyticsRow[];
}

export interface EmployeesAnalyticsDashboard {
  organizationId: string;
  period: KpiPeriod;
  tabs: EmployeeCategoryTab[];
  /** Основание разнесения по вкладкам (Q-AN-03: должность или роль доступа — не утверждено). */
  classification: KpiMethodology;
  timeTracker: KpiCell;
  notes: string[];
}

// ---------------------------------------------------------------------------------------------
// Пробные и первые продажи (ТЗ 2.5.7)
// ---------------------------------------------------------------------------------------------

export interface TrialSalesRow {
  key: string;
  label: string;
  bookings: number;
  bookedChildren: number;
  attended: number;
  noShow: number;
  firstSales: number;
  conversion: string | null;
}

export interface AdministratorSalesRow {
  adminId: string;
  fullName: string;
  branchId: string | null;
  /** Первые продажи (FIRST_SALE) за период по снимку ответственного администратора. */
  firstSales: number;
  firstSalesAmount: string;
  renewal: KpiCell;
  turnover: KpiCell;
  planFulfilment: KpiCell;
  eventSales: KpiCell;
  goodsSales: KpiCell;
  professionalQualities: KpiCell;
}

export interface TrialsAnalyticsView {
  organizationId: string;
  period: KpiPeriod;
  totals: TrialSalesRow;
  byDay: TrialSalesRow[];
  byBranch: TrialSalesRow[];
  byCoach: TrialSalesRow[];
  byGroup: TrialSalesRow[];
  byDirection: TrialSalesRow[];
  /** Платные пробные: начислено за пробные и зачтено в абонемент — раздельно, без выручки. */
  paidTrials: {
    count: number;
    charged: string;
    offsetAmount: string;
    offsetCount: number;
  };
  administrators: AdministratorSalesRow[];
  formula: { numerator: string; denominator: string; windowDays: number; windowAgreed: boolean };
  methodology: KpiMethodology;
  notes: string[];
}

// ---------------------------------------------------------------------------------------------
// Детализация карточек (список детей без ПДн)
// ---------------------------------------------------------------------------------------------

export const KPI_CHILD_DRILL_CARDS = ['active-children', 'renewal', 'retention', 'churn'] as const;
export type KpiChildDrillCard = (typeof KPI_CHILD_DRILL_CARDS)[number];

export interface KpiChildDrillRow {
  childId: string;
  childCode: string;
  /** Филиал (для списков по базе администратора — филиал закрепления). */
  branchId: string | null;
  /** renewal: продлил; retention: остался действующим на конец; churn/active-children — null. */
  flag: boolean | null;
}

export interface KpiChildDrillResult {
  card: KpiChildDrillCard;
  period: KpiPeriod;
  /** Число строк = значение (знаменатель) соответствующей карточки. */
  total: number;
  /** Для renewal/retention: числитель карточки. */
  flagged: number | null;
  page: number;
  pageSize: number;
  rows: KpiChildDrillRow[];
}

// ---------------------------------------------------------------------------------------------
// Снимок показателей периода (ТЗ 2.5.8; этап 7, пакет G; ADR-062)
// ---------------------------------------------------------------------------------------------

/** Версия состава и правил снимка KPI (хранится в снимке). */
export const KPI_SNAPSHOT_METHODOLOGY_VERSION = 'kpi-snapshot-v1';

/**
 * Зафиксированные значения KPI организации за месяц: те же карточки, таблица филиалов и финансовый блок, что
 * показывает панель (одни и те же сервисы, второй формулы нет). Неизменяем; повторная фиксация — новая версия.
 * Не связан с закрытием финансового месяца и зарплатным периодом.
 */
export interface KpiSnapshotPayload {
  dashboard: KpiDashboard;
  branches: KpiBranchTable;
  finance: KpiFinanceBlock;
}

export interface KpiSnapshotInfo {
  id: string;
  kind: 'KPI';
  organizationId: string;
  /** Первый день месяца. */
  month: string;
  version: number;
  methodologyVersion: string;
  period: KpiPeriod;
  fixedAt: string;
  fixedBy: { id: string; fullName: string } | null;
}

export interface KpiSnapshotView extends KpiSnapshotInfo {
  payload: KpiSnapshotPayload;
  /** Разделы, включённые при фиксации (зависят от прав фиксировавшего): например, ФОТ — `analytics.fot.read`. */
  sections: { fot: boolean };
}

export interface KpiSnapshotCreateRequest {
  organizationId?: string;
  month: string;
  requestKey: string;
}
