import {
  DEFAULT_LOCALE,
  REPORT_LIMITS,
  type BaseReportInfo,
  type CatalogDataset,
  type CatalogDimension,
  type CatalogUnavailable,
  type ReportFilter,
  type ReportFilterOp,
  type ReportQuery,
  type ReportResultColumn,
} from '@izumrud/shared';
import { toApiError } from '@/shared/api/errors';
import type { Messages } from '@/shared/i18n';
import { formatMoney, formatPercent } from '@/shared/lib/format';
import { stripInternalCodes } from '@/shared/lib/public-text';

export const EXPORT_POLL_MS = 1500;
export const NONE = '__none__';

export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

// --------------------------------------------------------------------------- подписи

/** «Методика не утверждена»; без кода вопроса — причина с сервера без служебных идентификаторов. */
export function unavailableLabel(item: CatalogUnavailable, m: Messages): string {
  if (item.questionId) return m.rep.methodNotApproved;
  return (item.reason && stripInternalCodes(item.reason)) || m.rep.methodNotApproved;
}

const numberFormat = new Intl.NumberFormat(DEFAULT_LOCALE, { maximumFractionDigits: 6 });

/** Значение ячейки: деньги — строка (без float), счётчики — число, null → «—». */
export function formatCell(
  column: Pick<ReportResultColumn, 'type'>,
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined || value === '') return '—';
  switch (column.type) {
    case 'money':
      return formatMoney(String(value));
    case 'percent':
      return formatPercent(value);
    case 'int':
    case 'decimal':
      return /^-?\d+(\.\d+)?$/.test(String(value))
        ? numberFormat.format(String(value) as unknown as number)
        : String(value);
    default:
      return String(value);
  }
}

/**
 * Маршрут страницы существующего отчёта: только `webPath` из API (внутренний путь приложения);
 * внешние и некорректные значения игнорируются.
 */
export function reportWebRoute(report: Pick<BaseReportInfo, 'webPath'>): string | null {
  const path = report.webPath;
  if (!path || !path.startsWith('/') || path.startsWith('//')) return null;
  return path;
}

/**
 * Вычисляемый набор данных (ОПиУ, KPI): считается сервисом-источником, без детализации, сводной таблицы и
 * фильтров. Признак выводится из каталога: ни один показатель не поддерживает детализацию и ни у одного
 * измерения нет операторов фильтра.
 */
export function isComputedDataset(dataset: CatalogDataset | undefined): boolean {
  if (!dataset || dataset.measures.length === 0) return false;
  return (
    dataset.measures.every((x) => !x.drill) &&
    dataset.dimensions.every((d) => d.filterOps.length === 0)
  );
}

// --------------------------------------------------------------------------- ошибки

/** Понятное русское сообщение об ошибке запуска отчёта (400/403/413 и т. д.). */
export function reportErrorMessage(error: unknown, m: Messages): string {
  const e = toApiError(error);
  if (e.code === 'NETWORK_ERROR') return m.rep.errors.network;
  if (e.status === 413) return m.rep.errors.tooLarge;
  if (e.status === 403) return m.rep.errors.forbidden;
  if (e.status === 400 || e.status === 422) {
    const details = (e.details ?? []).flatMap((d) => d.messages ?? []);
    const text = details.length > 0 ? details.join('; ') : e.message;
    return text ? text : m.rep.errors.badRequest;
  }
  return m.rep.errors.generic;
}

/** Ошибка выгрузки: тело ответа при `responseType: blob` недоступно, поэтому ориентируемся на статус. */
export function exportErrorMessage(error: unknown, m: Messages): string {
  const e = toApiError(error);
  if (e.code === 'NETWORK_ERROR') return m.rep.errors.network;
  if (e.status === 413) return m.rep.errors.exportTooLarge;
  if (e.status === 403) return m.rep.errors.exportForbidden;
  if (e.status === 400 || e.status === 422) return m.rep.errors.exportBad;
  return m.rep.errors.exportGeneric;
}

// --------------------------------------------------------------------------- черновик конструктора

export interface DraftFilter {
  id: string;
  dimension: string;
  op: ReportFilterOp;
  /** eq: [значение]; in: список; between: [от, до]. */
  values: string[];
}

export interface BuilderDraft {
  dataset: string;
  measures: string[];
  rows: string[];
  columns: string[];
  filters: DraftFilter[];
  from: string;
  to: string;
}

export function emptyDraft(from: string, to: string): BuilderDraft {
  return { dataset: '', measures: [], rows: [], columns: [], filters: [], from, to };
}

let filterSeq = 0;
export const newFilterId = (): string => `f${++filterSeq}`;

export function newFilter(dimension: CatalogDimension): DraftFilter {
  const op = dimension.filterOps[0] ?? 'eq';
  return {
    id: newFilterId(),
    dimension: dimension.key,
    op,
    values: op === 'between' ? ['', ''] : [''],
  };
}

export function datasetOf(catalog: { datasets: CatalogDataset[] } | undefined, key: string) {
  return catalog?.datasets.find((d) => d.key === key);
}

export function periodMonths(from: string, to: string): number {
  const f = Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7));
  const t = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  return t - f + 1;
}

/** Фильтр в виде запроса API; неполный фильтр возвращает null. */
export function filterToApi(f: DraftFilter): ReportFilter | null {
  const values = f.values.map((v) => v.trim()).filter((v) => v !== '');
  if (f.op === 'between') {
    return values.length === 2 ? { dimension: f.dimension, op: 'between', value: values } : null;
  }
  if (f.op === 'in') {
    return values.length > 0 ? { dimension: f.dimension, op: 'in', value: values } : null;
  }
  return values[0] ? { dimension: f.dimension, op: 'eq', value: values[0] } : null;
}

export function filterFromApi(f: ReportFilter): DraftFilter {
  const values = Array.isArray(f.value) ? [...f.value] : [f.value];
  return { id: newFilterId(), dimension: f.dimension, op: f.op, values };
}

/** Запрос конструктора из черновика (без проверки — см. validateDraft). */
export function draftToQuery(
  draft: BuilderDraft,
  dataset: CatalogDataset | undefined,
  organizationId?: string,
): ReportQuery {
  const filters = draft.filters.flatMap((f) => {
    const api = filterToApi(f);
    return api ? [api] : [];
  });
  const base: ReportQuery = {
    dataset: draft.dataset,
    measures: draft.measures,
    rows: draft.rows,
    columns: draft.columns,
    filters,
  };
  if (dataset && dataset.timeKind !== 'none') {
    base.period =
      dataset.timeKind === 'asof'
        ? { from: draft.to, to: draft.to }
        : { from: draft.from, to: draft.to };
  }
  if (organizationId) base.organizationId = organizationId;
  return base;
}

/**
 * Проверка черновика по лимитам REPORT_LIMITS (повторяет проверки сервера, чтобы показать ошибку до запроса).
 * Возвращает список сообщений; пустой список — запрос корректен.
 */
export function validateDraft(
  draft: BuilderDraft,
  dataset: CatalogDataset | undefined,
  m: Messages,
  limits: typeof REPORT_LIMITS = REPORT_LIMITS,
): string[] {
  const v = m.rep.builder.valid;
  const errors: string[] = [];
  if (!draft.dataset || !dataset) {
    return [v.dataset];
  }
  if (draft.measures.length === 0) errors.push(v.measuresMin);
  if (draft.measures.length > limits.maxMeasures)
    errors.push(fill(v.measuresMax, { n: limits.maxMeasures }));
  if (draft.rows.length > limits.maxRowDimensions)
    errors.push(fill(v.rowsMax, { n: limits.maxRowDimensions }));
  if (draft.columns.length > limits.maxColumnDimensions)
    errors.push(fill(v.columnsMax, { n: limits.maxColumnDimensions }));
  for (const c of draft.columns) {
    if (draft.rows.includes(c)) {
      const label = dataset.dimensions.find((d) => d.key === c)?.label ?? c;
      errors.push(fill(v.columnDup, { label }));
    }
  }
  if (draft.filters.length > limits.maxFilters)
    errors.push(fill(v.filtersMax, { n: limits.maxFilters }));
  draft.filters.forEach((f, i) => {
    const n = i + 1;
    const filled = f.values.map((x) => x.trim()).filter((x) => x !== '');
    if (f.op === 'between') {
      if (filled.length !== 2) errors.push(fill(v.filterBetween, { n }));
      else if ((filled[0] as string) > (filled[1] as string))
        errors.push(fill(v.filterBetweenOrder, { n }));
    } else if (filled.length === 0) {
      errors.push(fill(v.filterIncomplete, { n }));
    } else if (f.op === 'in' && filled.length > limits.maxFilterValues) {
      errors.push(fill(v.filterValuesMax, { n, max: limits.maxFilterValues }));
    }
  });
  if (dataset.timeKind === 'range') {
    if (!draft.from || !draft.to) errors.push(v.periodRequired);
    else if (draft.from > draft.to) errors.push(v.periodOrder);
    else if (periodMonths(draft.from, draft.to) > limits.maxPeriodMonths)
      errors.push(fill(v.periodMax, { n: limits.maxPeriodMonths }));
  } else if (dataset.timeKind === 'asof' && !draft.to) {
    errors.push(v.dateRequired);
  }
  return errors;
}

/** Переставить элемент массива (порядок группировки). */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item as T);
  return next;
}

/** Ячейка, выбранная для детализации. */
export interface DrillTarget {
  rowKeys: Record<string, string | null>;
  columnValue?: string | null;
  measure: string;
  rowLabel: string;
  columnLabel: string;
  value: string;
}

/** Ключ идемпотентности выгрузки (≤ 80 символов); crypto.randomUUID недоступен вне защищённого контекста. */
export function newRequestKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

const REF_SOURCE =
  'ТЗ\\s*\\d+(?:\\.\\d+)*(?:\\s*,\\s*\\d+(?:\\.\\d+)+)*|Q-[A-Z]+-\\d+[a-z]?|ADR-\\d+';
const refsIn = (s: string): string[] => s.match(new RegExp(REF_SOURCE, 'g')) ?? [];

/**
 * Отделяет служебные ссылки (пункты ТЗ, коды открытых вопросов, идентификаторы методик) от описания отчёта:
 * пользователю показывается чистый текст, основание — в подсказке.
 */
export function splitReportDescription(text: string): { text: string; refs: string[] } {
  const refs: string[] = [];
  // Внутренняя методика целиком: «; база процента — методика royalty-base-v1 (Q-…)».
  let out = text.replace(/;?\s*база процента\s*—\s*методика\s+[\w-]+(?:\s*\([^)]*\))?/gi, (m) => {
    refs.push(...refsIn(m));
    return '';
  });
  // Скобки, содержащие только ссылки.
  out = out.replace(/\s*\(([^()]*)\)/g, (m, inner: string) => {
    const found = refsIn(inner);
    if (found.length === 0) return m;
    if (inner.replace(new RegExp(REF_SOURCE, 'g'), '').replace(/[\s,;/]+/g, '') !== '') return m;
    refs.push(...found);
    return '';
  });
  // Оставшиеся ссылки (после тире, внутри скобок со словами).
  out = out.replace(new RegExp(REF_SOURCE, 'g'), (m) => {
    refs.push(m);
    return '';
  });
  out = out
    .replace(/\(\s*[,;\s]*\)/g, '')
    .replace(/\s*[,;]\s*\)/g, ')')
    .replace(/\s*[,;—]\s*([.)])/g, '$1')
    .replace(/\s*[—,;]\s*$/g, '')
    .replace(/\s+([.,;)])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { text: out, refs: [...new Set(refs)] };
}
