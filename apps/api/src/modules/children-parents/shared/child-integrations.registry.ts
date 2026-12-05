import { Injectable } from '@nestjs/common';
import type { ChildFinanceSummary, ChildIntegrations, ChildServiceSummary } from '@izumrud/shared';
import type { AccessContext } from '../../access-control/access-context.js';

export interface ChildServicesData {
  services: ChildServiceSummary[];
  groups: { id: string; name: string }[];
  coaches: { id: string; fullName: string }[];
}

/** Провайдер данных модуля «Зачисление и услуги» для реестра и карточки ребёнка. */
export interface ChildServicesProvider {
  /** null — у пользователя нет права просмотра услуг (данные не раскрываются). */
  forChildren(
    ctx: AccessContext,
    childIds: string[],
  ): Promise<Map<string, ChildServicesData> | null>;
}

/** Провайдер модуля «Финансы»: долг, остаток лицевого счёта, к оплате (ТЗ 2.1.1, 2.1.2, 2.2.11). */
export interface ChildFinanceProvider {
  /** null — у пользователя нет права просмотра финансов. */
  forChildren(
    ctx: AccessContext,
    childIds: string[],
  ): Promise<Map<string, ChildFinanceSummary> | null>;
  /** Дети с задолженностью (фильтр списка детей). null — нет права. */
  debtorIds(ctx: AccessContext): Promise<string[] | null>;
}

/**
 * Реестр интеграций (ADR-016): модуль «Дети и родители» не зависит от модулей следующих этапов.
 * Модуль-провайдер регистрируется при старте; пока его нет, данные остаются NOT_CONNECTED.
 */
@Injectable()
export class ChildIntegrationsRegistry {
  private servicesProvider: ChildServicesProvider | null = null;
  private financeProvider: ChildFinanceProvider | null = null;

  registerServices(provider: ChildServicesProvider) {
    this.servicesProvider = provider;
  }

  registerFinance(provider: ChildFinanceProvider) {
    this.financeProvider = provider;
  }

  get finance(): ChildFinanceProvider | null {
    return this.financeProvider;
  }

  async enrich<T extends { id: string; integrations: Partial<ChildIntegrations> }>(
    ctx: AccessContext,
    items: T[],
  ): Promise<T[]> {
    if (items.length === 0) return items;
    if (this.financeProvider) {
      const fin = await this.financeProvider.forChildren(
        ctx,
        items.map((i) => i.id),
      );
      if (fin)
        for (const item of items) {
          // Ребёнок вне области права на финансы — данные не раскрываются (остаётся NOT_CONNECTED).
          const f = fin.get(item.id);
          if (f)
            item.integrations = { ...item.integrations, finance: { status: 'AVAILABLE', data: f } };
        }
    }
    if (!this.servicesProvider) return items;
    const data = await this.servicesProvider.forChildren(
      ctx,
      items.map((i) => i.id),
    );
    if (!data) return items;
    for (const item of items) {
      const d = data.get(item.id) ?? { services: [], groups: [], coaches: [] };
      item.integrations = {
        ...item.integrations,
        services: { status: 'AVAILABLE', data: d.services },
        groups: { status: 'AVAILABLE', data: d.groups },
        coaches: { status: 'AVAILABLE', data: d.coaches },
      };
    }
    return items;
  }
}
