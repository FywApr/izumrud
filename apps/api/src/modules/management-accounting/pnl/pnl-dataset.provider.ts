import { Injectable, OnModuleInit } from '@nestjs/common';
import { PERMISSIONS, type PnlFigureSet, type ReportQuery } from '@izumrud/shared';
import type { AccessContext } from '../../access-control/access-context.js';
import { resolveOrganizationForRequest } from '../../access-control/resolve-organization.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  ComputedDatasetRegistry,
  type ComputedDatasetProvider,
  type ComputedGroup,
  type ComputedResult,
} from '../../analytics/catalog/computed.js';
import type { ValidatedQuery } from '../../analytics/catalog/validate-query.js';
import { nextMonth } from '../../finance/domain/billing.js';
import { D, money, ZERO, type Decimal } from '../../finance/domain/money.js';
import { PnlService } from './pnl.service.js';

/**
 * Вычисляемый набор данных «ОПиУ» каталога конструктора (ТЗ 2.5.8, 2.5.16): значения берутся из
 * `PnlService.report()` (та же формула, что на странице ОПиУ). По месяцам периода суммируется; если величина
 * недоступна (null) хотя бы в одном месяце — итог null.
 */
@Injectable()
export class PnlDatasetProvider implements ComputedDatasetProvider, OnModuleInit {
  readonly datasetKey = 'pnl' as const;

  constructor(
    private readonly registry: ComputedDatasetRegistry,
    private readonly pnl: PnlService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AccessContext, v: ValidatedQuery, _query: ReportQuery): Promise<ComputedResult> {
    const orgId = await resolveOrganizationForRequest(
      this.prisma,
      ctx,
      PERMISSIONS.PNL_READ,
      v.organizationId ?? undefined,
    );
    const period = v.period!;
    const months: string[] = [];
    for (let m = `${period.from.slice(0, 7)}-01`; m <= period.to; m = nextMonth(m)) months.push(m);
    const keys = v.measures.map((m) => m.key as keyof PnlFigureSet);
    const byDim = new Set(v.rows.map((r) => r.key));

    type Acc = { dims: ComputedGroup['dims']; sums: Map<string, Decimal | null> };
    const groups = new Map<string, Acc>();
    const totals = new Map<string, Decimal | null>();
    const add = (map: Map<string, Decimal | null>, key: string, value: string | null) => {
      const prev = map.has(key) ? map.get(key)! : ZERO;
      map.set(key, prev === null || value === null ? null : prev.add(D(value)));
    };
    for (const month of months) {
      const report = await this.pnl.report(ctx, { organizationId: orgId, month });
      for (const k of keys) add(totals, k, report.totals[k] as string | null);
      for (const r of report.rows.filter((x) => x.level === 'BRANCH')) {
        const dims: ComputedGroup['dims'] = {};
        if (byDim.has('month')) dims.month = { value: month.slice(0, 7), label: month.slice(0, 7) };
        if (byDim.has('branch'))
          dims.branch = { value: r.branchId, label: r.branchName || 'Без филиала' };
        const id = `${dims.month?.value ?? ''}|${dims.branch?.value ?? ''}`;
        let acc = groups.get(id);
        if (!acc) groups.set(id, (acc = { dims, sums: new Map() }));
        for (const k of keys) add(acc.sums, k, r.figures[k] as string | null);
      }
    }
    const fmt = (m: Map<string, Decimal | null>) =>
      Object.fromEntries(
        keys.map((k) => {
          const x = m.get(k);
          return [k, x === null || x === undefined ? null : money(x)];
        }),
      );
    const list: ComputedGroup[] = v.rows.length
      ? [...groups.values()]
          .map((g) => ({ dims: g.dims, values: fmt(g.sums) }))
          .sort((a, b) =>
            `${a.dims.month?.value ?? ''}${a.dims.branch?.label ?? ''}`.localeCompare(
              `${b.dims.month?.value ?? ''}${b.dims.branch?.label ?? ''}`,
              'ru',
            ),
          )
      : [{ dims: {}, values: fmt(totals) }];
    return {
      groups: list,
      totals: fmt(totals),
      notes: [
        'Значения — отчёт ОПиУ (ТЗ 2.5.16): доход по методу начисления; результат предварительный',
        'Расходы, ФОТ и общесетевые величины определены только на уровне организации: по филиалам — пусто',
      ],
    };
  }
}
