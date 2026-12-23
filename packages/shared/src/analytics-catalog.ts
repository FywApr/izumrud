/**
 * Контракты движка аналитики и базовых отчётов (ТЗ 2.5.1, 2.5.8; ADR-064; этап 7, пакет C).
 * Каталог наборов данных живёт на сервере; клиент получает только ключи, подписи и типы (без SQL) и
 * передаёт обратно только ключи и значения фильтров. Деньги — строки с двумя знаками (Decimal на сервере).
 * Ничего из Node/Prisma/NestJS здесь импортировать нельзя.
 */

/** Лимиты движка (ADR-064). Нарушение — явная ошибка 400/413, а не молчаливое усечение. */
export const REPORT_LIMITS = {
  /** Период — не более 24 месяцев (как MAX_SERIES_MONTHS). */
  maxPeriodMonths: 24,
  /** Строк в JSON-ответе (после группировки/сводной таблицы). */
  maxRows: 5000,
  /** Строк в Excel (выгрузка фоново, если больше `syncExportRows`). */
  maxExportRows: 100_000,
  /** Строк, до которых Excel строится синхронно в ответе запроса. */
  syncExportRows: 5000,
  maxMeasures: 8,
  maxRowDimensions: 3,
  maxColumnDimensions: 1,
  /** Различных значений измерения столбцов (сводная таблица). */
  maxColumnValues: 40,
  maxFilters: 10,
  maxFilterValues: 100,
  /** Размер страницы JSON-результата и детализации. */
  maxPageSize: 500,
  defaultPageSize: 100,
  maxDrillPageSize: 200,
} as const;

export type ReportMeasureType = 'money' | 'int' | 'decimal';
export type ReportDimensionType = 'id' | 'enum' | 'date' | 'month' | 'text';
export type ReportAggregator = 'sum' | 'count' | 'count_distinct';
export type ReportFilterOp = 'eq' | 'in' | 'between';

/** «Природа» суммы (ТЗ 2.5.4): доход, деньги, долг и обязательства не смешиваются. */
export type ReportAmountNature =
  'ACCRUAL' | 'CASH' | 'DEBT' | 'LIABILITY' | 'ADJUSTMENT' | 'PAYROLL' | 'COUNT';

/**
 * Как набор данных использует период запроса:
 * `range` — фильтр по дате факта «с — по»; `asof` — состояние на дату «по»; `none` — текущее состояние.
 */
export type ReportTimeKind = 'range' | 'asof' | 'none';

export interface CatalogDimension {
  key: string;
  label: string;
  type: ReportDimensionType;
  filterOps: ReportFilterOp[];
  /** Можно ли использовать в строках/столбцах (false — только фильтр). */
  groupable: boolean;
  /** Для `enum`: допустимые значения и подписи. */
  enumValues?: { value: string; label: string }[];
  /** Для `id`: эндпоинт справочника значений для UI (если есть). */
  lookup?: string;
}

export interface CatalogMeasure {
  key: string;
  label: string;
  type: ReportMeasureType;
  aggregator: ReportAggregator;
  nature: ReportAmountNature;
  /** Показатель зарплатных сумм (требует отдельное право analytics.fot.read). */
  sensitive: boolean;
  /** Есть детализация до первичных записей. */
  drill: boolean;
  description?: string;
}

/** Показатель/измерение, исключённое из каталога из-за неутверждённой методики: «Методика не утверждена». */
export interface CatalogUnavailable {
  key: string;
  label: string;
  /** Идентификатор открытого вопроса (docs/open-questions.md); null — реализуется в другом пакете этапа 7. */
  questionId: string | null;
  reason: string;
}

export interface CatalogDataset {
  key: string;
  label: string;
  description: string;
  timeKind: ReportTimeKind;
  timeLabel: string | null;
  /** Право источника данных. */
  permission: string;
  dimensions: CatalogDimension[];
  measures: CatalogMeasure[];
  unavailable: CatalogUnavailable[];
  /** Дефолт для новых отчётов. */
  defaultMeasures: string[];
}

export interface ReportCatalog {
  datasets: CatalogDataset[];
  /** Наборы данных, которых нет в конструкторе, и где смотреть (базовый отчёт/другой пакет). */
  deferred: CatalogUnavailable[];
  limits: typeof REPORT_LIMITS;
}

export interface ReportFilter {
  dimension: string;
  op: ReportFilterOp;
  /** `eq`: строка; `in`: массив; `between`: массив из двух значений [от, до] (даты/месяцы). */
  value: string | string[];
}

export interface ReportPeriod {
  /** ГГГГ-ММ-ДД, включительно. */
  from: string;
  to: string;
}

/** Запрос конструктора. Ключи проверяются по белому списку каталога; SQL от клиента не принимается. */
export interface ReportQuery {
  dataset: string;
  measures: string[];
  rows?: string[];
  columns?: string[];
  filters?: ReportFilter[];
  period?: ReportPeriod;
  /** Сузить до одной организации (проверяется область доступа). */
  organizationId?: string;
}

export interface ReportResultColumn {
  /** Ключ значения в `rows[].values` (для сводной таблицы — составной). */
  key: string;
  label: string;
  role: 'dimension' | 'measure';
  type: ReportMeasureType | ReportDimensionType | 'percent';
  /** Для столбцов-показателей. */
  measureKey?: string;
  /** Для сводной таблицы: значение измерения столбцов (id/ключ). */
  columnValue?: string | null;
  nature?: ReportAmountNature;
}

export interface ReportResultRow {
  /** Значения измерений строки для детализации (id/ключ; null — «не указано»). */
  keys: Record<string, string | null>;
  /** Значения ячеек: измерения — подписи, показатели — строки (money/decimal) или числа (int). */
  values: Record<string, string | number | null>;
}

export interface ReportResult {
  dataset: string;
  title: string;
  generatedAt: string;
  period: ReportPeriod | null;
  columns: ReportResultColumn[];
  rows: ReportResultRow[];
  /** Итог по всем строкам запроса (считается отдельным агрегатом, а не суммой страницы). */
  totals: Record<string, string | number | null> | null;
  page: number;
  pageSize: number;
  totalRows: number;
  /** Пояснения («остатки лицевых счетов — не выручка», «методика не утверждена» и т. п.). */
  notes: string[];
  /** Допустима ли детализация ячеек (`POST /reports/drill`). */
  drillable: boolean;
  /** Запрос конструктора, по которому получен результат (для детализации и сохранения в шаблон). */
  query?: ReportQuery;
}

export interface ReportDrillRequest {
  query: ReportQuery;
  /** `ReportResultRow.keys` выбранной строки; пустой объект — итоговая строка. */
  rowKeys: Record<string, string | null>;
  /** Для сводной таблицы: `columnValue` выбранного столбца. */
  columnValue?: string | null;
  /** Показатель ячейки. */
  measure: string;
  page?: number;
  pageSize?: number;
}

export interface ReportDrillColumn {
  key: string;
  label: string;
  type: 'text' | 'money' | 'int' | 'date' | 'id';
}

export interface ReportDrillResult {
  dataset: string;
  measure: string;
  columns: ReportDrillColumn[];
  rows: Record<string, string | number | null>[];
  page: number;
  pageSize: number;
  total: number;
  /** Сумма показателя по всем записям детализации (равна значению ячейки). */
  sum: string | null;
}

// --------------------------------------------------------------------------- базовые отчёты 2.5.1

export type BaseReportSource = 'builder' | 'service' | 'existing';

export interface BaseReportInfo {
  key: string;
  title: string;
  description: string;
  source: BaseReportSource;
  /** Набор данных каталога (для `builder`). */
  dataset: string | null;
  /** Права, нужные для запуска (все). */
  permissions: string[];
  /** Для `existing`: путь API существующего отчёта (устарело — используйте `webPath`). */
  existingPath: string | null;
  /** Маршрут страницы веб-приложения, где доступен отчёт (для `existing` и, где применимо, остальных). */
  webPath?: string | null;
  /** Поддерживаемые фильтры верхнего уровня. */
  filters: ('period' | 'organization' | 'branch')[];
  exportable: boolean;
  /** Пока недоступен из-за неутверждённой методики. */
  unavailable: CatalogUnavailable | null;
}

export interface BaseReportRunRequest {
  organizationId?: string;
  branchId?: string;
  from?: string;
  to?: string;
  /** Дополнительные фильтры по измерениям набора данных (для `builder`-пресетов). */
  filters?: ReportFilter[];
  page?: number;
  pageSize?: number;
}

// --------------------------------------------------------------------------- шаблоны и выгрузки

/** До решения Q-AN-02 допускаются только личные шаблоны. */
export const REPORT_VISIBILITIES = ['PRIVATE', 'ORGANIZATION'] as const;
export type ReportVisibility = (typeof REPORT_VISIBILITIES)[number];

/** Конфиг шаблона = запрос без периода-даты (период задаётся при запуске). */
export type ReportTemplateConfig = Omit<ReportQuery, 'organizationId'>;

export interface ReportTemplateView {
  id: string;
  organizationId: string;
  ownerUserId: string;
  name: string;
  /** Краткое описание шаблона (необязательно). */
  description?: string | null;
  dataset: string;
  config: ReportTemplateConfig;
  visibility: ReportVisibility;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export const REPORT_EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED'] as const;
export type ReportExportStatus = (typeof REPORT_EXPORT_STATUSES)[number];

export interface ReportExportView {
  id: string;
  organizationId: string;
  title: string;
  status: ReportExportStatus;
  rowCount: number | null;
  error: string | null;
  /** Файл готов к скачиванию владельцем (`GET /reports/exports/:id/download`). */
  downloadable: boolean;
  createdAt: string;
  finishedAt: string | null;
}

/** Источник выгрузки: ровно один из трёх. */
export interface ReportExportRequest {
  /** Идемпотентность: повтор с тем же ключом возвращает ту же выгрузку (≤ 80 символов). */
  requestKey: string;
  organizationId?: string;
  query?: ReportQuery;
  baseReport?: { key: string } & BaseReportRunRequest;
  templateId?: string;
  /** Для шаблона: период запуска. */
  from?: string;
  to?: string;
}

/** Результат `POST /reports/export`: небольшие отчёты — сразу файлом (200), большие — 202 с `ReportExportView`. */
export const REPORT_EXPORT_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const REPORT_AUDIT_ACTIONS = {
  TEMPLATE_CREATED: 'analytics.report_template.created',
  TEMPLATE_UPDATED: 'analytics.report_template.updated',
  TEMPLATE_ARCHIVED: 'analytics.report_template.archived',
  EXPORT_REQUESTED: 'analytics.report.export_requested',
  EXPORT_COMPLETED: 'analytics.report.exported',
  EXPORT_FAILED: 'analytics.report.export_failed',
  EXPORT_DOWNLOADED: 'analytics.report.export_downloaded',
} as const;
