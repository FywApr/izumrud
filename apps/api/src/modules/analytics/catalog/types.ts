import type {
  CatalogUnavailable,
  PermissionCode,
  ReportAggregator,
  ReportAmountNature,
  ReportDimensionType,
  ReportFilterOp,
  ReportMeasureType,
  ReportTimeKind,
} from '@izumrud/shared';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import type { FinanceCore } from '../../finance/finance-core.js';

/**
 * Внутренние определения каталога (ADR-064). Весь SQL здесь — константы и параметры `Prisma.sql`;
 * идентификаторы колонок/таблиц и алиасы не приходят от клиента.
 */
export type Sql = Prisma.Sql;

export interface ScopeDeps {
  core: FinanceCore;
}

export interface JoinDef {
  key: string;
  sql: Sql;
  /** Другие соединения, без которых это не работает. */
  requires?: string[];
}

export interface DimensionDef {
  key: string;
  label: string;
  type: ReportDimensionType;
  /** Значение измерения (идентификатор/ключ), приводимое к тексту. */
  value: Sql;
  /** Подпись (текст); для `enum` не нужна — берётся из `enumValues`. */
  display?: Sql;
  /** Тип параметра при сравнении значения. */
  cast: 'uuid' | 'text';
  filterOps: ReportFilterOp[];
  enumValues?: { value: string; label: string }[];
  lookup?: string;
  needs?: string[];
  /** false — только фильтр (например, филиал ребёнка через EXISTS). */
  groupable?: boolean;
  /** Собственное условие фильтра (для не-группируемых измерений). */
  filterSql?: (values: string[]) => Sql;
}

export interface MeasureDef {
  key: string;
  label: string;
  type: ReportMeasureType;
  aggregator: ReportAggregator;
  nature: ReportAmountNature;
  /** Агрегатное выражение. */
  sql: Sql;
  needs?: string[];
  /** Дополнительные права (помимо права набора данных). */
  permissions?: PermissionCode[];
  sensitive?: boolean;
  description?: string;
  /** Условие отбора первичных записей детализации (если показатель — не по всем записям). */
  drillWhere?: Sql;
  /** Значение показателя на одну первичную запись (для сверки суммы детализации с ячейкой). */
  drillValue?: Sql;
}

export interface DrillColumnDef {
  key: string;
  label: string;
  type: 'text' | 'money' | 'int' | 'date' | 'id';
  sql: Sql;
}

export interface DatasetDef {
  key: string;
  label: string;
  description: string;
  /**
   * Набор данных считается существующим сервисом (ОПиУ, KPI), а не SQL каталога: значения берутся из тех же
   * расчётов, что и страницы «ОПиУ»/«Ключевые показатели» (второй формулы нет). SQL-поля такого набора —
   * заглушки, движок их не использует; детализация ячеек не поддерживается.
   */
  computed?: { provider: 'pnl' | 'kpi' };
  /** Права источника: все обязательны; первое определяет область данных. */
  permissions: PermissionCode[];
  /** `FROM …` с алиасами. */
  from: Sql;
  joins: JoinDef[];
  /** Постоянное условие набора данных (например, только проведённые занятия). */
  where?: Sql;
  /** Выражение организации для сужения до одной организации. */
  organization: Sql;
  /** Условие области доступа пользователя; null — нет доступа. */
  scope: (ctx: AccessContext, deps: ScopeDeps) => Sql | null;
  time: {
    kind: ReportTimeKind;
    label: string | null;
    /** Условие периода по датам «с — по» (ГГГГ-ММ-ДД). */
    range?: (from: string, to: string) => Sql;
  };
  /** Префикс `WITH …` (журнал лицевых счетов на дату); для `asof`-наборов. */
  cte?: (asOf: Date, deps: ScopeDeps) => Sql;
  dimensions: DimensionDef[];
  measures: MeasureDef[];
  unavailable: CatalogUnavailable[];
  defaultMeasures: string[];
  drill: {
    columns: DrillColumnDef[];
    needs?: string[];
    orderBy: Sql;
  };
}
