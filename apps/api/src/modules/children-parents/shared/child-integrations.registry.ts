import { Injectable } from '@nestjs/common';
import type { ChildIntegrations, ChildServiceSummary } from '@izumrud/shared';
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

/**
 * Реестр интеграций (ADR-016): модуль «Дети и родители» не зависит от модулей следующих этапов.
 * Модуль-провайдер регистрируется при старте; пока его нет, данные остаются NOT_CONNECTED.
 */
@Injectable()
export class ChildIntegrationsRegistry {
  private servicesProvider: ChildServicesProvider | null = null;

  registerServices(provider: ChildServicesProvider) {
    this.servicesProvider = provider;
  }

  async enrich<T extends { id: string; integrations: Partial<ChildIntegrations> }>(
    ctx: AccessContext,
    items: T[],
  ): Promise<T[]> {
    if (!this.servicesProvider || items.length === 0) return items;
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
