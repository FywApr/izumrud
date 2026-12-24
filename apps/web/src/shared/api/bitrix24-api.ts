import type {
  Bitrix24ChildStatus,
  Bitrix24ConnectionView,
  Bitrix24DryRunResult,
  Bitrix24EntityType,
  Bitrix24EventType,
  Bitrix24InboundItemView,
  Bitrix24InboundStatus,
  Bitrix24JournalEntryView,
  Bitrix24PrimaryProviderView,
  CrmCheckResult,
  CrmWebhookSecretResult,
  Paginated,
  PrimaryCrmProvider,
} from '@izumrud/shared';
import { http } from './http';

const BASE = '/integrations/bitrix24';

/** Настройки в теле PUT / dry-run: null в соответствии поля — очистить, отсутствие — без изменений. */
export interface Bitrix24SettingsInput {
  eventTypes?: Bitrix24EventType[];
  mapping?: Record<string, string | null>;
  branch?: { field: string | null; map: Record<string, string>; defaultBranchId: string | null };
  childDefaultStatus?: Bitrix24ChildStatus;
}

/** Тело PUT /integrations/bitrix24. Секреты только записываются. */
export interface Bitrix24ConnectionUpdate {
  organizationId: string;
  restWebhookUrl?: string;
  clearRestWebhookUrl?: boolean;
  applicationToken?: string;
  clearApplicationToken?: boolean;
  enabled?: boolean;
  settings?: Bitrix24SettingsInput;
}

export interface Bitrix24DryRunInput {
  organizationId: string;
  entityType: Bitrix24EntityType;
  entityId?: string;
  sample: { fields: Record<string, unknown>; contact?: Record<string, unknown> | null };
  settings?: Bitrix24SettingsInput;
}

export interface Bitrix24EventsQuery {
  organizationId: string;
  status?: Bitrix24InboundStatus;
  entityId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface Bitrix24JournalQuery {
  organizationId: string;
  action?: string;
  status?: string;
  inboundEventId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export const bitrix24QueryKeys = {
  all: ['bitrix24'] as const,
  connection: (organizationId: string) => ['bitrix24', 'connection', organizationId] as const,
  primary: (organizationId: string) => ['bitrix24', 'primary', organizationId] as const,
  events: (query: Bitrix24EventsQuery) => ['bitrix24', 'events', query] as const,
  journal: (query: Bitrix24JournalQuery) => ['bitrix24', 'journal', query] as const,
};

/** Интеграция с Битрикс24 (доработки 17.12.2026, Б1/Б2). Секреты API не возвращает. */
export const bitrix24Api = {
  async getConnection(organizationId: string) {
    return (await http.get<Bitrix24ConnectionView>(BASE, { params: { organizationId } })).data;
  },
  async updateConnection(body: Bitrix24ConnectionUpdate) {
    return (await http.put<Bitrix24ConnectionView>(BASE, body)).data;
  },
  async check(organizationId: string) {
    return (await http.post<CrmCheckResult>(`${BASE}/check`, { organizationId })).data;
  },
  /** Секрет показывается один раз — результат не кэшируется в Query. */
  async rotateWebhookSecret(organizationId: string) {
    return (await http.post<CrmWebhookSecretResult>(`${BASE}/webhook-secret`, { organizationId }))
      .data;
  },
  async getPrimary(organizationId: string) {
    return (
      await http.get<Bitrix24PrimaryProviderView>(`${BASE}/primary-provider`, {
        params: { organizationId },
      })
    ).data;
  },
  async setPrimary(body: { organizationId: string; provider: PrimaryCrmProvider; confirm: true }) {
    return (await http.put<Bitrix24PrimaryProviderView>(`${BASE}/primary-provider`, body)).data;
  },
  async dryRun(body: Bitrix24DryRunInput) {
    return (await http.post<Bitrix24DryRunResult>(`${BASE}/dry-run`, body)).data;
  },
  async events(query: Bitrix24EventsQuery) {
    return (
      await http.get<Paginated<Bitrix24InboundItemView>>(`${BASE}/events`, {
        params: clean(query),
      })
    ).data;
  },
  async rerun(eventId: string) {
    return (await http.post<Bitrix24InboundItemView>(`${BASE}/events/${eventId}/rerun`)).data;
  },
  async journal(query: Bitrix24JournalQuery) {
    return (
      await http.get<Paginated<Bitrix24JournalEntryView>>(`${BASE}/journal`, {
        params: clean(query),
      })
    ).data;
  },
};
