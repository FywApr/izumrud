import { Injectable } from '@nestjs/common';
import type { ReportQuery } from '@izumrud/shared';
import type { AccessContext } from '../../access-control/access-context.js';
import type { ValidatedQuery } from './validate-query.js';

/** Одна строка результата вычисляемого набора данных: значения измерений (ключ, подпись) и показателей. */
export interface ComputedGroup {
  dims: Record<string, { value: string | null; label: string }>;
  /** Деньги — строки `NUMERIC(14,2)`; `null` — значение недоступно (права, область, методика). */
  values: Record<string, string | number | null>;
}

export interface ComputedResult {
  groups: ComputedGroup[];
  totals: Record<string, string | number | null>;
  notes: string[];
}

/**
 * Провайдер вычисляемого набора данных (ADR-064, пакет G): результат строится существующим сервисом
 * (ОПиУ, KPI), а не SQL каталога. Права набора и показателей проверены до вызова; область пользователя и
 * права источников провайдер соблюдает через те же сервисы, что и страницы-источники.
 */
export interface ComputedDatasetProvider {
  readonly datasetKey: 'pnl' | 'kpi';
  run(ctx: AccessContext, v: ValidatedQuery, query: ReportQuery): Promise<ComputedResult>;
}

/**
 * Реестр провайдеров. Провайдеры регистрируются при старте модулей-владельцев (без циклических импортов:
 * движок отчётов не зависит от модулей ОПиУ/KPI).
 */
@Injectable()
export class ComputedDatasetRegistry {
  private readonly providers = new Map<string, ComputedDatasetProvider>();
  register(provider: ComputedDatasetProvider): void {
    this.providers.set(provider.datasetKey, provider);
  }
  get(key: string): ComputedDatasetProvider | undefined {
    return this.providers.get(key);
  }
}
