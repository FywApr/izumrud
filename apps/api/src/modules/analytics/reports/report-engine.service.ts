import { HttpStatus, Injectable } from '@nestjs/common';
import { Semaphore } from '../../../common/semaphore.js';
import {
  REPORT_LIMITS,
  type ReportDrillColumn,
  type ReportDrillRequest,
  type ReportDrillResult,
  type ReportQuery,
  type ReportResult,
  type ReportResultColumn,
  type ReportResultRow,
} from '@izumrud/shared';
import { AppException } from '../../../common/errors/app.exception.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessContext } from '../../access-control/access-context.js';
import { D, money } from '../../finance/domain/money.js';
import { FinanceCore, endOfDayInstant, today } from '../../finance/finance-core.js';
import { ComputedDatasetRegistry } from '../catalog/computed.js';
import type { DatasetDef, DimensionDef, MeasureDef, Sql } from '../catalog/types.js';
import {
  validateQuery,
  validateValue,
  measureAllowed,
  type ValidatedQuery,
} from '../catalog/validate-query.js';

const S = Prisma.sql;
const NONE_LABEL = 'Не указано';
/** Таймаут интерактивных отчётов (ТЗ 3: отчёт за месяц ≤ 15 с); фоновые выгрузки — дольше. */
const DEFAULT_TIMEOUT_MS = 15_000;
/**
 * Максимум одновременных read-only транзакций отчётного движка на процесс. Дашборды запускают десятки отчётов
 * через Promise.all; без ограничения при конкуренции запросов исчерпывается пул соединений (500 «timeout exceeded
 * when trying to connect» / «Unable to start a transaction»). Ожидание — в очереди, результаты не меняются.
 */
const ENGINE_CONCURRENCY = 4;

export interface RunOptions {
  /** Максимум строк результата; превышение — явная ошибка 413. */
  limit?: number;
  /** `statement_timeout`, мс (по умолчанию 15 000; фоновые выгрузки — больше). */
  timeoutMs?: number;
}

type Row = Record<string, unknown>;

function tooLarge(message: string): AppException {
  return new AppException('PAYLOAD_TOO_LARGE', message, HttpStatus.PAYLOAD_TOO_LARGE);
}

/**
 * Движок отчётов (ADR-064, ТЗ 2.5.1, 2.5.8). Принимает проверенный по каталогу запрос и строит один
 * параметризованный SELECT (`Prisma.sql`) в read-only транзакции с `statement_timeout = 15 s`.
 * Область доступа пользователя добавляется всегда; итоги считаются отдельным агрегатом, а не суммой
 * строк (нет двойного счёта уникальных значений).
 */
@Injectable()
export class ReportEngineService {
  /** Изменяемая копия лимитов (тесты уменьшают порог синхронной выгрузки). */
  readonly limits: { -readonly [K in keyof typeof REPORT_LIMITS]: number } = { ...REPORT_LIMITS };

  private readonly slots = new Semaphore(ENGINE_CONCURRENCY);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: FinanceCore,
    private readonly computed: ComputedDatasetRegistry,
  ) {}

  /** Проверка запроса по каталогу и права пользователя на организацию; возвращает проверенный запрос. */
  validate(ctx: AccessContext, query: ReportQuery): ValidatedQuery {
    const v = validateQuery(query, ctx, today());
    if (v.organizationId) {
      const permission = v.dataset.permissions[0]!;
      const f = ctx.scopeFilter(permission);
      const branchIds = f.kind === 'scoped' ? f.branchIds : [];
      // Чужая организация не раскрывается: 404, а не 403.
      if (!ctx.canAccessAny(permission, v.organizationId, branchIds))
        throw AppException.notFound('Организация не найдена');
    }
    return v;
  }

  async run(
    ctx: AccessContext,
    query: ReportQuery,
    options: RunOptions = {},
  ): Promise<ReportResult> {
    const v = this.validate(ctx, query);
    if (v.dataset.computed) return this.runComputed(ctx, v, query);
    const limit = Math.min(options.limit ?? this.limits.maxRows, this.limits.maxExportRows);
    const base = this.base(ctx, v, []);
    const dims = [...v.rows, ...v.columns];
    const pivot = v.columns.length > 0;

    const select: Sql[] = [];
    dims.forEach((d, i) => {
      select.push(S`${d.value}::text AS ${Prisma.raw(`d${i}`)}`);
      select.push(
        S`${d.display ? S`${d.display}::text` : S`NULL::text`} AS ${Prisma.raw(`l${i}`)}`,
      );
    });
    v.measures.forEach((m, j) => select.push(S`${m.sql} AS ${Prisma.raw(`m${j}`)}`));
    const positions = dims.flatMap((_, i) => [i * 2 + 1, i * 2 + 2]);
    const groupBy = dims.length ? S`GROUP BY ${Prisma.raw(positions.join(', '))}` : Prisma.empty;
    const orderBy = dims.length
      ? S`ORDER BY ${Prisma.raw(dims.flatMap((_, i) => [`${i * 2 + 2} NULLS LAST`, `${i * 2 + 1} NULLS LAST`]).join(', '))}`
      : Prisma.empty;
    const groupLimit = pivot ? limit * this.limits.maxColumnValues : limit;

    const measureSelect = Prisma.join(
      v.measures.map((m, j) => S`${m.sql} AS ${Prisma.raw(`m${j}`)}`),
      ', ',
    );

    const [groups, totals, columnTotals] = await this.readOnly(options.timeoutMs, async (tx) => {
      // Без измерений запрос групп — тот же агрегат без GROUP BY (ровно одна строка, те же столбцы `m*`), что и
      // запрос итогов: второй проход по данным не нужен.
      const g =
        dims.length === 0
          ? null
          : await tx.$queryRaw<Row[]>(
              S`${base.cte} SELECT ${Prisma.join(select, ', ')} ${base.from} WHERE ${base.where}
          ${groupBy} ${orderBy} LIMIT ${groupLimit + 1}`,
            );
      const t = await tx.$queryRaw<Row[]>(
        S`${base.cte} SELECT ${measureSelect} ${base.from} WHERE ${base.where}`,
      );
      let ct: Row[] = [];
      if (pivot) {
        const col = v.columns[0]!;
        ct = await tx.$queryRaw<Row[]>(
          S`${base.cte} SELECT ${col.value}::text AS d0, ${measureSelect} ${base.from} WHERE ${base.where}
            GROUP BY 1`,
        );
      }
      return [g ?? t, t[0] ?? {}, ct] as const;
    });

    if (groups.length > groupLimit)
      throw tooLarge(
        `Результат превышает ${limit} строк: добавьте фильтры, сузьте период или уменьшите детализацию`,
      );

    return { ...this.shape(v, groups, totals, columnTotals, limit), query };
  }

  /**
   * Вычисляемый набор данных (ОПиУ, KPI): строки и итоги дал сервис-источник. Сводная таблица и фильтры не
   * поддерживаются (клиент уведомляется ошибкой 400), детализация — на странице источника.
   */
  private async runComputed(
    ctx: AccessContext,
    v: ValidatedQuery,
    query: ReportQuery,
  ): Promise<ReportResult> {
    if (v.columns.length > 0 || v.filters.length > 0)
      throw AppException.validation([
        {
          field: v.columns.length ? 'columns' : 'filters',
          messages: [`Набор данных «${v.dataset.label}» не поддерживает сводную таблицу и фильтры`],
        },
      ]);
    const provider = this.computed.get(v.dataset.computed!.provider);
    if (!provider)
      throw new AppException('INTERNAL_ERROR', 'Набор данных временно недоступен', 500);
    const out = await provider.run(ctx, v, query);
    const columns: ReportResultColumn[] = [
      ...v.rows.map((d): ReportResultColumn => ({
        key: d.key,
        label: d.label,
        role: 'dimension',
        type: d.type,
      })),
      ...v.measures.map((m): ReportResultColumn => ({
        key: m.key,
        label: m.label,
        role: 'measure',
        type: m.type,
        measureKey: m.key,
        nature: m.nature,
      })),
    ];
    const rows: ReportResultRow[] = out.groups.map((g) => {
      const keys: Record<string, string | null> = {};
      const values: Record<string, string | number | null> = {};
      for (const d of v.rows) {
        keys[d.key] = g.dims[d.key]?.value ?? null;
        values[d.key] = g.dims[d.key]?.label ?? NONE_LABEL;
      }
      for (const m of v.measures) values[m.key] = g.values[m.key] ?? null;
      return { keys, values };
    });
    const totals: Record<string, string | number | null> = {};
    for (const m of v.measures) totals[m.key] = out.totals[m.key] ?? null;
    return {
      dataset: v.dataset.key,
      title: v.dataset.label,
      generatedAt: new Date().toISOString(),
      period: v.period,
      columns,
      rows,
      totals,
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes: out.notes,
      drillable: false,
      query,
    };
  }

  // --------------------------------------------------------------------------- детализация

  /** Первичные записи ячейки (область доступа и права — те же, что у отчёта). */
  async drill(ctx: AccessContext, req: ReportDrillRequest): Promise<ReportDrillResult> {
    const v = this.validate(ctx, req.query);
    if (v.dataset.computed)
      throw AppException.badRequest(
        `Детализация набора «${v.dataset.label}» — на странице-источнике (ОПиУ/Ключевые показатели)`,
      );
    const measure = v.dataset.measures.find((m) => m.key === req.measure);
    if (!measure)
      throw AppException.validation([
        { field: 'measure', messages: [`Неизвестный показатель «${String(req.measure)}»`] },
      ]);
    if (!measureAllowed(measure, ctx)) throw AppException.forbidden();

    const extra: Sql[] = [];
    const rowKeys = req.rowKeys ?? {};
    for (const [key, value] of Object.entries(rowKeys)) {
      const dim = v.rows.find((r) => r.key === key);
      if (!dim)
        throw AppException.validation([
          { field: 'rowKeys', messages: [`Измерение «${key}» не входит в строки отчёта`] },
        ]);
      extra.push(this.keyCondition(dim, value, 'rowKeys'));
    }
    if (req.columnValue !== undefined) {
      const col = v.columns[0];
      if (!col)
        throw AppException.validation([
          { field: 'columnValue', messages: ['В отчёте нет измерения столбцов'] },
        ]);
      extra.push(this.keyCondition(col, req.columnValue, 'columnValue'));
    }
    if (measure.drillWhere) extra.push(measure.drillWhere);

    const needs = [...(v.dataset.drill.needs ?? []), ...(measure.needs ?? [])];
    const base = this.base(ctx, v, extra, needs);
    const pageSize = Math.min(
      Math.max(req.pageSize ?? this.limits.defaultPageSize, 1),
      this.limits.maxDrillPageSize,
    );
    const page = Math.max(req.page ?? 1, 1);
    const columns = v.dataset.drill.columns;
    const select = Prisma.join(
      columns.map((c, i) => S`${c.sql} AS ${Prisma.raw(`c${i}`)}`),
      ', ',
    );
    const sumSql = measure.drillValue ? S`, SUM(${measure.drillValue}) AS s` : S``;

    const [rows, agg] = await this.readOnly(undefined, async (tx) => {
      const r = await tx.$queryRaw<Row[]>(
        S`${base.cte} SELECT ${select} ${base.from} WHERE ${base.where}
          ORDER BY ${v.dataset.drill.orderBy} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      );
      const a = await tx.$queryRaw<Row[]>(
        S`${base.cte} SELECT COUNT(*) AS n ${sumSql} ${base.from} WHERE ${base.where}`,
      );
      return [r, a[0] ?? {}] as const;
    });

    const outColumns: ReportDrillColumn[] = columns.map((c) => ({
      key: c.key,
      label: c.label,
      type: c.type,
    }));
    return {
      dataset: v.dataset.key,
      measure: measure.key,
      columns: outColumns,
      rows: rows.map((r) => {
        const out: Record<string, string | number | null> = {};
        columns.forEach((c, i) => {
          const val = r[`c${i}`];
          out[c.key] =
            val === null || val === undefined
              ? null
              : c.type === 'money'
                ? money(val as Prisma.Decimal)
                : c.type === 'int'
                  ? Number(val)
                  : String(val);
        });
        return out;
      }),
      page,
      pageSize,
      total: Number(agg.n ?? 0),
      sum: measure.drillValue ? money((agg.s as Prisma.Decimal | null) ?? 0) : null,
    };
  }

  // --------------------------------------------------------------------------- построение SQL

  private keyCondition(dim: DimensionDef, value: string | null, field: string): Sql {
    if (value === null) return S`${dim.value} IS NULL`;
    const v = validateValue(dim, value, field);
    return dim.cast === 'uuid' ? S`${dim.value} = ${v}::uuid` : S`${dim.value}::text = ${v}`;
  }

  /** Общие части запроса: WITH, FROM + нужные JOIN, WHERE (область, организация, период, фильтры). */
  private base(ctx: AccessContext, v: ValidatedQuery, extra: Sql[], extraNeeds: string[] = []) {
    const ds: DatasetDef = v.dataset;
    const scope = ds.scope(ctx, { core: this.core });
    if (!scope) throw AppException.forbidden();

    const conds: Sql[] = [scope];
    if (ds.where) conds.push(ds.where);
    if (v.organizationId) conds.push(S`${ds.organization} = ${v.organizationId}::uuid`);
    if (ds.time.kind === 'range' && v.period && ds.time.range)
      conds.push(ds.time.range(v.period.from, v.period.to));
    for (const f of v.filters) conds.push(this.filterCondition(f.dimension, f.op, f.values));
    conds.push(...extra);

    const need = new Set<string>(extraNeeds);
    for (const d of [...v.rows, ...v.columns, ...v.filters.map((f) => f.dimension)])
      for (const n of d.needs ?? []) need.add(n);
    for (const m of v.measures) for (const n of m.needs ?? []) need.add(n);
    // Замыкание по `requires`.
    let changed = true;
    while (changed) {
      changed = false;
      for (const j of ds.joins)
        if (need.has(j.key))
          for (const r of j.requires ?? [])
            if (!need.has(r)) {
              need.add(r);
              changed = true;
            }
    }
    const joins = ds.joins.filter((j) => need.has(j.key)).map((j) => j.sql);
    const from = S`FROM ${ds.from} ${joins.length ? Prisma.join(joins, ' ') : Prisma.empty}`;

    const asOf = ds.time.kind === 'asof' && v.period ? endOfDayInstant(v.period.to) : null;
    const cte = ds.cte && asOf ? ds.cte(asOf, { core: this.core }) : Prisma.empty;
    return { cte, from, where: Prisma.join(conds, ' AND ') };
  }

  private filterCondition(dim: DimensionDef, op: string, values: string[]): Sql {
    if (dim.filterSql) return dim.filterSql(values);
    const cast = (x: string) => (dim.cast === 'uuid' ? S`${x}::uuid` : S`${x}::text`);
    const expr = dim.cast === 'uuid' ? dim.value : S`${dim.value}::text`;
    if (op === 'between') return S`${expr} BETWEEN ${cast(values[0]!)} AND ${cast(values[1]!)}`;
    if (op === 'eq') return S`${expr} = ${cast(values[0]!)}`;
    return S`${expr} IN (${Prisma.join(values.map(cast))})`;
  }

  /** Read-only транзакция с таймаутом; тяжёлые запросы завершаются явной ошибкой, а не зависанием. */
  private async readOnly<T>(
    timeoutMs: number | undefined,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const ms = Math.trunc(timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      return await this.slots.run(() =>
        this.prisma.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
            // Число (не строка клиента): значение приводится к целому выше.
            await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${ms}`);
            return fn(tx);
          },
          { timeout: ms * 3 + 10_000, maxWait: 15_000 },
        ),
      );
    } catch (error) {
      const text = error instanceof Error ? error.message : '';
      if (/statement timeout|canceling statement/i.test(text))
        throw tooLarge(
          'Отчёт слишком тяжёлый для выполнения за отведённое время: сузьте период или добавьте фильтры',
        );
      throw error;
    }
  }

  // --------------------------------------------------------------------------- форматирование

  private cell(m: MeasureDef, value: unknown): string | number {
    if (m.type === 'int') return Number(value ?? 0);
    if (m.type === 'money') return money((value as Prisma.Decimal | null) ?? 0);
    return D((value as Prisma.Decimal | null) ?? 0).toFixed(2);
  }

  private dimLabel(dim: DimensionDef, value: string | null, label: string | null): string {
    if (value === null) return NONE_LABEL;
    if (dim.enumValues) return dim.enumValues.find((e) => e.value === value)?.label ?? value;
    return label ?? value;
  }

  private shape(
    v: ValidatedQuery,
    groups: Row[],
    totals: Row,
    columnTotals: Row[],
    limit: number,
  ): ReportResult {
    const nRows = v.rows.length;
    const dimColumns: ReportResultColumn[] = v.rows.map((d) => ({
      key: d.key,
      label: d.label,
      role: 'dimension',
      type: d.type,
    }));
    const measureCols = (columnValue: string | null | undefined, colLabel?: string) =>
      v.measures.map((m): ReportResultColumn => ({
        key: columnValue === undefined ? m.key : `cv:${columnValue ?? ''}:${m.key}`,
        label: colLabel ? `${colLabel} · ${m.label}` : m.label,
        role: 'measure',
        type: m.type,
        measureKey: m.key,
        nature: m.nature,
        ...(columnValue === undefined ? {} : { columnValue }),
      }));

    const rows: ReportResultRow[] = [];
    let columns: ReportResultColumn[];
    const totalsOut: Record<string, string | number | null> = {};

    if (v.columns.length === 0) {
      columns = [...dimColumns, ...measureCols(undefined)];
      for (const g of groups) {
        const keys: Record<string, string | null> = {};
        const values: Record<string, string | number | null> = {};
        v.rows.forEach((d, i) => {
          const val = (g[`d${i}`] as string | null) ?? null;
          keys[d.key] = val;
          values[d.key] = this.dimLabel(d, val, (g[`l${i}`] as string | null) ?? null);
        });
        v.measures.forEach((m, j) => (values[m.key] = this.cell(m, g[`m${j}`])));
        rows.push({ keys, values });
      }
      v.measures.forEach((m, j) => (totalsOut[m.key] = this.cell(m, totals[`m${j}`])));
    } else {
      const col = v.columns[0] as DimensionDef;
      const colMeta = new Map<string, { value: string | null; label: string }>();
      const byRow = new Map<string, ReportResultRow>();
      for (const g of groups) {
        const colValue = (g[`d${nRows}`] as string | null) ?? null;
        const colKey = colValue ?? '';
        if (!colMeta.has(colKey))
          colMeta.set(colKey, {
            value: colValue,
            label: this.dimLabel(col, colValue, (g[`l${nRows}`] as string | null) ?? null),
          });
        const keys: Record<string, string | null> = {};
        const values: Record<string, string | number | null> = {};
        const rowId: string[] = [];
        v.rows.forEach((d, i) => {
          const val = (g[`d${i}`] as string | null) ?? null;
          keys[d.key] = val;
          rowId.push(val ?? '\u0000');
          values[d.key] = this.dimLabel(d, val, (g[`l${i}`] as string | null) ?? null);
        });
        const id = rowId.join('\u0001');
        let row = byRow.get(id);
        if (!row) {
          row = { keys, values };
          byRow.set(id, row);
          rows.push(row);
        }
        v.measures.forEach((m, j) => {
          (row as ReportResultRow).values[`cv:${colValue ?? ''}:${m.key}`] = this.cell(
            m,
            g[`m${j}`],
          );
        });
      }
      if (colMeta.size > this.limits.maxColumnValues)
        throw tooLarge(
          `Измерение «${col.label}» даёт более ${this.limits.maxColumnValues} столбцов: добавьте фильтры`,
        );
      const ordered = [...colMeta.values()].sort((a, b) => a.label.localeCompare(b.label, 'ru'));
      columns = [...dimColumns];
      for (const c of ordered) columns.push(...measureCols(c.value, c.label));
      // Пустые ячейки сводной таблицы — нули своего типа.
      for (const r of rows)
        for (const c of ordered)
          v.measures.forEach((m) => {
            const key = `cv:${c.value ?? ''}:${m.key}`;
            if (r.values[key] === undefined) r.values[key] = this.cell(m, 0);
          });
      for (const c of ordered) {
        const t = columnTotals.find((x) => ((x.d0 as string | null) ?? null) === c.value);
        v.measures.forEach((m, j) => {
          totalsOut[`cv:${c.value ?? ''}:${m.key}`] = this.cell(m, t?.[`m${j}`]);
        });
      }
    }

    if (rows.length > limit)
      throw tooLarge(
        `Результат превышает ${limit} строк: добавьте фильтры или уменьшите детализацию`,
      );

    const notes: string[] = [];
    if (v.dataset.time.kind === 'asof') notes.push(`Состояние на конец даты ${v.period?.to ?? ''}`);
    if (v.dataset.time.kind === 'none') notes.push('Текущее состояние на момент формирования');
    if (v.measures.some((m) => m.nature === 'LIABILITY'))
      notes.push('Остатки лицевых счетов и возвраты — обязательства школы, не выручка (ТЗ 2.5.4)');
    if (v.dataset.unavailable.length)
      notes.push(
        'Не рассчитывается (методика не утверждена или реализуется отдельно): ' +
          v.dataset.unavailable.map((u) => u.label).join('; '),
      );

    return {
      dataset: v.dataset.key,
      title: v.dataset.label,
      generatedAt: new Date().toISOString(),
      period: v.period,
      columns,
      rows,
      totals: totalsOut,
      page: 1,
      pageSize: Math.max(rows.length, 1),
      totalRows: rows.length,
      notes,
      drillable: true,
    };
  }
}

/** Постраничная выдача уже вычисленного результата (итоги и список столбцов не меняются). */
export function paginate(
  result: ReportResult,
  page = 1,
  pageSize: number = REPORT_LIMITS.defaultPageSize,
): ReportResult {
  const size = Math.min(Math.max(pageSize, 1), REPORT_LIMITS.maxPageSize);
  const p = Math.max(page, 1);
  return {
    ...result,
    rows: result.rows.slice((p - 1) * size, p * size),
    page: p,
    pageSize: size,
    totalRows: result.rows.length,
  };
}
