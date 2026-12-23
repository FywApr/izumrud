import { Injectable, OnModuleInit } from '@nestjs/common';
import type { ReportQuery } from '@izumrud/shared';
import type { AccessContext } from '../../access-control/access-context.js';
import {
  ComputedDatasetRegistry,
  type ComputedDatasetProvider,
  type ComputedResult,
} from '../catalog/computed.js';
import type { ValidatedQuery } from '../catalog/validate-query.js';
import { KpiDashboardService } from './dashboard.service.js';

/**
 * Вычисляемый набор данных «KPI» каталога конструктора (ТЗ 2.5.2, 2.5.8): значения карточек панели
 * (`KpiDashboardService.dashboard()`); нет числа (права, данные, методика) — пустая ячейка.
 */
@Injectable()
export class KpiDatasetProvider implements ComputedDatasetProvider, OnModuleInit {
  readonly datasetKey = 'kpi' as const;

  constructor(
    private readonly registry: ComputedDatasetRegistry,
    private readonly dashboard: KpiDashboardService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async run(ctx: AccessContext, v: ValidatedQuery, _query: ReportQuery): Promise<ComputedResult> {
    const period = v.period!;
    const d = await this.dashboard.dashboard(ctx, {
      from: period.from,
      to: period.to,
      ...(v.organizationId ? { organizationId: v.organizationId } : {}),
    });
    const byCode = new Map(d.cards.map((c) => [c.code, c]));
    const values: Record<string, string | null> = {};
    for (const m of v.measures) {
      const c = byCode.get(m.key);
      values[m.key] = c && c.status === 'OK' ? c.value : null;
    }
    return {
      groups: [{ dims: {}, values }],
      totals: values,
      notes: [
        'Значения — карточки панели ключевых показателей; пустая ячейка — нет данных, прав или методика не утверждена',
      ],
    };
  }
}
