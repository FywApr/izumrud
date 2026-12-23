import {
  REPORT_LIMITS,
  type CatalogDataset,
  type PermissionCode,
  type ReportCatalog,
  type ReportFilter,
  type ReportFilterOp,
  type ReportPeriod,
  type ReportQuery,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { DATASETS, DATASET_BY_KEY, DEFERRED_DATASETS } from './datasets.js';
import type { DatasetDef, DimensionDef, MeasureDef } from './types.js';

/** Права пользователя для проверки каталога (в тестах подставляется набор кодов). */
export interface PermissionChecker {
  has(permission: PermissionCode): boolean;
}

export interface ValidatedFilter {
  dimension: DimensionDef;
  op: ReportFilterOp;
  values: string[];
}

export interface ValidatedQuery {
  dataset: DatasetDef;
  measures: MeasureDef[];
  rows: DimensionDef[];
  columns: DimensionDef[];
  filters: ValidatedFilter[];
  /** null — набор данных без периода (`none`). */
  period: ReportPeriod | null;
  organizationId: string | null;
}

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bad = (field: string, message: string) =>
  AppException.validation([{ field, messages: [message] }]);

function isRealDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Число календарных месяцев периода «с — по» включительно. */
export function periodMonths(from: string, to: string): number {
  const f = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7));
  const t = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  return t - f + 1;
}

export function validatePeriod(period: ReportPeriod, field = 'period'): void {
  if (!isRealDate(period.from) || !isRealDate(period.to))
    throw bad(field, 'Даты периода — в формате ГГГГ-ММ-ДД');
  if (period.from > period.to) throw bad(field, 'Начало периода позже конца');
  if (periodMonths(period.from, period.to) > REPORT_LIMITS.maxPeriodMonths)
    throw bad(field, `Период не более ${REPORT_LIMITS.maxPeriodMonths} месяцев`);
}

export function validateValue(dim: DimensionDef, value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200)
    throw bad(field, `Недопустимое значение фильтра «${dim.label}»`);
  switch (dim.type) {
    case 'id':
      if (!UUID_RE.test(value)) throw bad(field, `Значение «${dim.label}» — идентификатор`);
      return value.toLowerCase();
    case 'enum':
      if (!dim.enumValues?.some((e) => e.value === value))
        throw bad(field, `Недопустимое значение «${dim.label}»: ${value}`);
      return value;
    case 'month':
      if (!MONTH_RE.test(value)) throw bad(field, 'Месяц в формате ГГГГ-ММ');
      return value;
    case 'date':
      if (!isRealDate(value)) throw bad(field, 'Дата в формате ГГГГ-ММ-ДД');
      return value;
    default:
      return value;
  }
}

function pick<T extends { key: string }>(
  list: readonly T[],
  keys: readonly unknown[],
  field: string,
  what: string,
  max: number,
): T[] {
  if (!Array.isArray(keys)) throw bad(field, `Ожидается список (${what})`);
  if (keys.length > max) throw bad(field, `Не более ${max} (${what})`);
  const seen = new Set<string>();
  return keys.map((k) => {
    if (typeof k !== 'string') throw bad(field, `Ключ (${what}) должен быть строкой`);
    if (seen.has(k)) throw bad(field, `Повтор ключа «${k}» (${what})`);
    seen.add(k);
    const found = list.find((x) => x.key === k);
    if (!found) throw bad(field, `Неизвестный ключ «${k}» (${what}) — нет в каталоге`);
    return found;
  });
}

/** Права на набор данных; 403, если права источника нет. */
export function assertDatasetAccess(dataset: DatasetDef, user: PermissionChecker): void {
  for (const permission of dataset.permissions)
    if (!user.has(permission)) throw AppException.forbidden();
}

export function measureAllowed(measure: MeasureDef, user: PermissionChecker): boolean {
  return (measure.permissions ?? []).every((p) => user.has(p));
}

export function findDataset(key: unknown): DatasetDef {
  if (typeof key !== 'string' || !DATASET_BY_KEY.has(key))
    throw bad('dataset', `Неизвестный набор данных «${String(key)}» — нет в каталоге`);
  return DATASET_BY_KEY.get(key) as DatasetDef;
}

/**
 * Проверка запроса по белому списку каталога. Любой неизвестный ключ — 400; набор данных или
 * показатель без права — 403. SQL и идентификаторы колонок от клиента не принимаются.
 */
export function validateQuery(
  query: ReportQuery,
  user: PermissionChecker,
  today: string,
): ValidatedQuery {
  if (!query || typeof query !== 'object') throw bad('query', 'Пустой запрос');
  const dataset = findDataset(query.dataset);
  assertDatasetAccess(dataset, user);

  const measures = pick(
    dataset.measures,
    query.measures ?? [],
    'measures',
    'показатели',
    REPORT_LIMITS.maxMeasures,
  );
  if (measures.length === 0) throw bad('measures', 'Выберите хотя бы один показатель');
  for (const m of measures) if (!measureAllowed(m, user)) throw AppException.forbidden();

  const groupable = dataset.dimensions.filter((d) => d.groupable !== false);
  const rows = pick(
    groupable,
    query.rows ?? [],
    'rows',
    'измерения строк',
    REPORT_LIMITS.maxRowDimensions,
  );
  const columns = pick(
    groupable,
    query.columns ?? [],
    'columns',
    'измерения столбцов',
    REPORT_LIMITS.maxColumnDimensions,
  );
  for (const c of columns)
    if (rows.some((r) => r.key === c.key))
      throw bad('columns', `Измерение «${c.label}» уже используется в строках`);

  const rawFilters: ReportFilter[] = query.filters ?? [];
  if (!Array.isArray(rawFilters)) throw bad('filters', 'Ожидается список фильтров');
  if (rawFilters.length > REPORT_LIMITS.maxFilters)
    throw bad('filters', `Не более ${REPORT_LIMITS.maxFilters} фильтров`);
  const filters = rawFilters.map((f, i): ValidatedFilter => {
    const field = `filters[${i}]`;
    const dimension = dataset.dimensions.find((d) => d.key === f?.dimension);
    if (!dimension)
      throw bad(field, `Неизвестное измерение «${String(f?.dimension)}» — нет в каталоге`);
    if (!dimension.filterOps.includes(f.op))
      throw bad(field, `Оператор «${String(f.op)}» недоступен для «${dimension.label}»`);
    if (f.op === 'between') {
      if (!Array.isArray(f.value) || f.value.length !== 2)
        throw bad(field, 'Для «between» нужны два значения [от, до]');
      const values = f.value.map((v) => validateValue(dimension, v, field));
      if ((values[0] as string) > (values[1] as string))
        throw bad(field, 'Начало диапазона позже конца');
      return { dimension, op: f.op, values };
    }
    if (f.op === 'eq') {
      if (Array.isArray(f.value)) throw bad(field, 'Для «eq» ожидается одно значение');
      return { dimension, op: f.op, values: [validateValue(dimension, f.value, field)] };
    }
    if (!Array.isArray(f.value) || f.value.length === 0)
      throw bad(field, 'Для «in» ожидается непустой список');
    if (f.value.length > REPORT_LIMITS.maxFilterValues)
      throw bad(field, `Не более ${REPORT_LIMITS.maxFilterValues} значений`);
    return { dimension, op: f.op, values: f.value.map((v) => validateValue(dimension, v, field)) };
  });

  if (query.organizationId !== undefined && !UUID_RE.test(String(query.organizationId)))
    throw bad('organizationId', 'Организация — идентификатор');

  let period: ReportPeriod | null = null;
  if (dataset.time.kind !== 'none') {
    if (query.period) {
      validatePeriod(query.period);
      period = { from: query.period.from, to: query.period.to };
    } else {
      // По умолчанию — текущий месяц до сегодняшнего дня (для среза — сегодня).
      period = { from: `${today.slice(0, 7)}-01`, to: today };
    }
  }

  return {
    dataset,
    measures,
    rows,
    columns,
    filters,
    period,
    organizationId: query.organizationId ?? null,
  };
}

/** Каталог для UI: только то, что доступно пользователю по правам; без SQL. */
export function buildCatalogView(user: PermissionChecker): ReportCatalog {
  const datasets: CatalogDataset[] = [];
  for (const d of DATASETS) {
    if (!d.permissions.every((p) => user.has(p))) continue;
    datasets.push({
      key: d.key,
      label: d.label,
      description: d.description,
      timeKind: d.time.kind,
      timeLabel: d.time.label,
      permission: d.permissions[0] as string,
      dimensions: d.dimensions.map((x) => ({
        key: x.key,
        label: x.label,
        type: x.type,
        filterOps: x.filterOps,
        groupable: x.groupable !== false,
        ...(x.enumValues ? { enumValues: x.enumValues } : {}),
        ...(x.lookup ? { lookup: x.lookup } : {}),
      })),
      measures: d.measures
        .filter((m) => measureAllowed(m, user))
        .map((m) => ({
          key: m.key,
          label: m.label,
          type: m.type,
          aggregator: m.aggregator,
          nature: m.nature,
          sensitive: m.sensitive ?? false,
          drill: !d.computed,
          ...(m.description ? { description: m.description } : {}),
        })),
      unavailable: d.unavailable,
      defaultMeasures: d.defaultMeasures,
    });
  }
  return { datasets, deferred: DEFERRED_DATASETS, limits: REPORT_LIMITS };
}
