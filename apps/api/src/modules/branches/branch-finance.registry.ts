import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access-control/access-context.js';

export interface BranchFinanceMetrics {
  /** Начислено за период (доход по методу начисления, ТЗ 2.2.4) — строка NUMERIC. */
  revenue: string;
  /** Текущая задолженность по начислениям филиала. */
  debt: string;
}

export interface BranchFinanceProvider {
  /** null — у пользователя нет права просмотра финансов (данные не раскрываются). */
  metrics(
    ctx: AccessContext,
    branchIds: string[],
    from: string,
    to: string,
  ): Promise<Map<string, BranchFinanceMetrics> | null>;
}

/**
 * Реестр интеграции «Филиалы» ← «Финансы» (ТЗ 2.1.14): модуль «Финансы» регистрирует провайдер
 * при старте; без него выручка и задолженность остаются NOT_CONNECTED (ADR-016).
 */
@Injectable()
export class BranchFinanceRegistry {
  private provider: BranchFinanceProvider | null = null;

  register(provider: BranchFinanceProvider) {
    this.provider = provider;
  }

  get current() {
    return this.provider;
  }
}
