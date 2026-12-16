/**
 * Контракты аналитики клиентской работы и тренеров (ТЗ 2.4.2, 2.4.3, 2.3.10, 2.3.13; фаза B7).
 * Проценты — строки с одним знаком после точки (Decimal на сервере, округление «половина вверх»);
 * суммы — строки. Нулевая база — статус NO_DATA и `null` (ADR-016: не «0 %»).
 */

/** OK — значение рассчитано; NO_DATA — «Нет данных» (нулевая база / нет снимков); METHOD_NOT_APPROVED — «методика не утверждена». */
export const METRIC_STATUSES = ['OK', 'NO_DATA', 'METHOD_NOT_APPROVED'] as const;
export type MetricStatus = (typeof METRIC_STATUSES)[number];

export const METRIC_STATUS_LABELS: Record<MetricStatus, string> = {
  OK: 'Рассчитано',
  NO_DATA: 'Нет данных',
  METHOD_NOT_APPROVED: 'Методика не утверждена',
};

/** Целевое удержание по умолчанию (ТЗ 2.4.3), настраивается организацией. */
export const DEFAULT_RETENTION_TARGET_PERCENT = '95.0';
/** Дата-ориентир своевременной оплаты (ТЗ 2.3.10): оплата поступила к 20-му числу. */
export const TIMELY_PAYMENT_DAY = 20;

export interface RatioMetric {
  status: MetricStatus;
  /** Процент с одним знаком после точки; null при NO_DATA / METHOD_NOT_APPROVED. */
  percent: string | null;
  numerator: number | null;
  denominator: number | null;
}

export interface MoneyRatioMetric {
  status: MetricStatus;
  percent: string | null;
  /** Поступило к 20-му (сумма). */
  numerator: string | null;
  /** Начислено за период (сумма). */
  denominator: string | null;
}

export interface CountMetric {
  status: MetricStatus;
  value: number | null;
}

export interface RetentionMetric extends RatioMetric {
  targetPercent: string;
  /** null, пока нет данных. */
  meetsTarget: boolean | null;
}

export interface ClientWorkMetrics {
  /** Закреплённые дети на начало периода (каждый ребёнок — один раз). */
  assignedChildren: number;
  /** Из них действующие клиенты на начало периода (база удержания). */
  activeClients: number;
  renewal: RatioMetric;
  retention: RetentionMetric;
  /** Своевременная оплата (ТЗ 2.3.10): по месяцам, у которых 20-е число входит в период. */
  timelyPayment: MoneyRatioMetric;
  /** Покрытие базы контактами (ТЗ 2.4.3). */
  coverage: RatioMetric;
  /** Отток: клиенты базы на начало, не оставшиеся действующими на конец. */
  churn: { count: number; percent: string | null; status: MetricStatus };
  /** Риски по ежедневным снимкам: NO_DATA, если снимков за период нет. */
  risks: { status: MetricStatus; inPeriod: number | null; atEnd: number | null };
  resolvedRisks: CountMetric;
  /** ТЗ 2.3.13 не задаёт методику — METHOD_NOT_APPROVED (Q-PAY-08). */
  returningClients: CountMetric;
  taskCompletion: RatioMetric;
}

export interface ClientWorkRow {
  admin: { id: string; fullName: string } | null;
  branch: { id: string; name: string } | null;
  metrics: ClientWorkMetrics;
}

export interface ClientWorkReport {
  organizationId: string;
  period: { from: string; to: string };
  retentionTargetPercent: string;
  total: ClientWorkMetrics;
  byAdmin: ClientWorkRow[];
  byBranch: ClientWorkRow[];
}

export interface ClientWorkSeriesPoint {
  month: string;
  /** Две отдельные линии графика (ТЗ 2.4.3). */
  renewal: RatioMetric;
  retention: RetentionMetric;
}

export interface ClientWorkSeries {
  organizationId: string;
  retentionTargetPercent: string;
  items: ClientWorkSeriesPoint[];
}

export interface AnalyticsSettingsView {
  organizationId: string;
  retentionTargetPercent: string;
  /** Правило риска ТЗ 2.4.2 «посещаемость ниже порога»; по умолчанию выключено (Q-ADM-02). */
  lowAttendanceRiskEnabled: boolean;
  /** Правило риска ТЗ 2.4.2 «нет действующего меддопуска»; по умолчанию выключено (Q-ADM-02). */
  noMedicalClearanceRiskEnabled: boolean;
}

/**
 * Причины «зоны внимания» тренера (ТЗ 2.3.9, B13). Критерии ТЗ не перечислены (Q-HR-01) — только
 * сигналы из реальных данных:
 *  - RETENTION_BELOW_TARGET — удержание ниже цели организации (`retention_target_percent`);
 *  - RETENTION_NO_DATA — удержание не рассчитано (нулевая база);
 *  - CERTIFICATE_EXPIRED / CERTIFICATE_EXPIRING / CERTIFICATE_MISSING — 4 справки тренера (ТЗ 2.3.3),
 *    только если справки видны зрителю (`certificatesChecked`);
 *  - TASKS_OVERDUE — есть просроченные открытые задачи, назначенные учётной записи тренера.
 */
export const COACH_ATTENTION_REASONS = [
  'RETENTION_BELOW_TARGET',
  'RETENTION_NO_DATA',
  'CERTIFICATE_EXPIRED',
  'CERTIFICATE_EXPIRING',
  'CERTIFICATE_MISSING',
  'TASKS_OVERDUE',
] as const;
export type CoachAttentionReason = (typeof COACH_ATTENTION_REASONS)[number];

export const COACH_ATTENTION_REASON_LABELS: Record<CoachAttentionReason, string> = {
  RETENTION_BELOW_TARGET: 'Удержание ниже цели',
  RETENTION_NO_DATA: 'Нет данных по удержанию',
  CERTIFICATE_EXPIRED: 'Справка истекла',
  CERTIFICATE_EXPIRING: 'Справка истекает',
  CERTIFICATE_MISSING: 'Справка отсутствует',
  TASKS_OVERDUE: 'Просроченные задачи',
};

export interface CoachMetrics {
  coach: { id: string; fullName: string };
  /** Кадровая карточка тренера (ссылка на /employees/:id); null — тренер не сопоставлен с сотрудником. */
  employeeId: string | null;
  /** Дети с действующей основной услугой у тренера на конец периода. */
  children: number;
  groups: number;
  /** Присутствовал / все отметки на проведённых занятиях тренера (праздники и отмены не входят). */
  attendance: RatioMetric;
  renewal: RatioMetric;
  /** Удержание с целью организации (`retention_target_percent`, по умолчанию 95 %). */
  retention: RetentionMetric;
  /** Отток: клиенты тренера на начало периода, не оставшиеся действующими на конец. */
  churn: { count: number; percent: string | null; status: MetricStatus };
  trials: { bookings: number; attended: number; noShow: number };
  /** null — нет права coaches.analytics.finance.read. */
  debts: { children: number; amount: string } | null;
  /**
   * Оборот основных услуг (ТЗ 2.3.8). null — нет права coaches.analytics.finance.read; иначе
   * METHOD_NOT_APPROVED: методика (начислено или поступило, атрибуция) не утверждена — Q-DASH-01.
   */
  turnover: { status: MetricStatus; amount: string | null } | null;
  /** Справки тренера оценены (видны зрителю и есть кадровая карточка). */
  certificatesChecked: boolean;
  /** Причины зоны внимания; пусто — замечаний нет. */
  attention: CoachAttentionReason[];
}

export interface CoachMetricsReport {
  organizationId: string;
  period: { from: string; to: string };
  /** Цель удержания организации, % (одна строка, как в клиентской аналитике). */
  retentionTargetPercent: string;
  /** Финансовые колонки (долги, оборот) рассчитаны — есть coaches.analytics.finance.read в области. */
  financeVisible: boolean;
  items: CoachMetrics[];
}

/** Фильтры сводного дашборда тренеров (ТЗ 2.3.9): GET /analytics/coaches. */
export interface CoachesAnalyticsQuery {
  from: string;
  to: string;
  organizationId?: string;
  branchId?: string;
  /** Подразделение по кадровым назначениям сотрудника тренера, действовавшим в периоде. */
  departmentId?: string;
  coachId?: string;
}

/** Группа тренера с загрузкой (ТЗ 2.3.8): состав — текущий (дети с действующими услугами группы). */
export interface CoachGroupLoad {
  id: string;
  name: string;
  branch: { id: string; name: string };
  children: number;
  capacity: number;
  freePlaces: number;
  /** Дети / лимит × 100 %, один знак. */
  fillPercent: string | null;
  /** Посещаемость группы на проведённых занятиях тренера в периоде. */
  attendance: RatioMetric;
}

/** Статус справки тренера без файла и реквизитов (ТЗ 2.3.3). */
export interface CoachCertificateStatus {
  type: 'PSYCHONEURO_CERT' | 'TB_CERT' | 'NARCO_CERT' | 'NO_CRIMINAL_RECORD';
  status: 'VALID' | 'EXPIRING' | 'EXPIRED' | 'MISSING';
  validUntil: string | null;
}

/**
 * Индивидуальный дашборд тренера (ТЗ 2.3.8): GET /analytics/coaches/me (тренер — себя) и
 * GET /analytics/coaches/:id/dashboard (руководство в области; тренер — только себя, иначе 404).
 */
export interface CoachDashboard {
  organizationId: string;
  period: { from: string; to: string };
  retentionTargetPercent: string;
  financeVisible: boolean;
  coach: {
    id: string;
    fullName: string;
    employeeId: string | null;
    branches: { id: string; name: string }[];
  };
  /** Дети, группы, посещаемость, продление, удержание, отток, пробные, долги, зона внимания. */
  metrics: CoachMetrics;
  groups: CoachGroupLoad[];
  /** Средняя загрузка: Σ детей / Σ лимитов групп тренера. */
  load: RatioMetric;
  /** Занятия тренера в периоде: проведённые (окончились), предстоящие, отменённые. */
  lessons: { held: number; upcoming: number; cancelled: number };
  /**
   * Спортивные разряды (ТЗ 2.3.6): детей в заявках тренера, отправленных в периоде; присвоено разрядов
   * в периоде (child_rank_records); ожидают решения сейчас.
   */
  ranks: { submitted: number; assigned: number; pending: number };
  /**
   * Справки тренера (ТЗ 2.3.3): только статусы, без файлов. Видны самому тренеру и держателям
   * employees.documents.medical.read в области сотрудника; иначе `visible=false`, `items=null`.
   */
  certificates: { visible: boolean; items: CoachCertificateStatus[] | null };
  /** Открытые и просроченные задачи учётной записи тренера; null — у тренера нет учётной записи. */
  tasks: { open: number; overdue: number } | null;
  /**
   * Зарплата и начисления — только признак ссылки: суммы не передаются. OWN — своя ведомость
   * (GET /payroll/me/statements, payroll.read.own); MANAGE — ведомости периода (payroll.read); null — нет доступа.
   */
  payroll: { link: 'OWN' | 'MANAGE' | null };
}
