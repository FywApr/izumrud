import type {
  CrmActionKind,
  CrmActionResult,
  CrmBulkKind,
  CrmBulkPreview,
  CrmBulkResult,
  CrmCheckResult,
  CrmConnectionView,
  CrmEventStatus,
  CrmEventView,
  CrmLogEntryView,
  CrmStatusView,
  CrmWebhookSecretResult,
  Paginated,
} from '@izumrud/shared';
import { http } from './http';

/** Тело PUT /integrations/crm (UpdateCrmConnectionDto). Отсутствующее поле — без изменений. */
export interface CrmConnectionUpdate {
  organizationId: string;
  baseUrl?: string;
  /** Только запись: API токен не возвращает. */
  accessToken?: string;
  clearCredentials?: boolean;
  enabled?: boolean;
  taskDueHours?: number;
}

export interface CrmLogQuery {
  organizationId?: string;
  branchId?: string;
  action?: string;
  status?: string;
  kind?: string;
  externalId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface CrmEventsQuery {
  organizationId?: string;
  branchId?: string;
  childId?: string;
  status?: CrmEventStatus;
  kind?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface CrmActionInput {
  requestKey: string;
  parentId?: string;
  taskId?: string;
  branchId?: string;
  comment?: string;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Ключ идемпотентности (UUID, генерирует клиент; контракт CrmActionDto/CrmBulkSendDto). */
export const newRequestKey = () => crypto.randomUUID();

export const crmQueryKeys = {
  all: ['crm'] as const,
  connection: (organizationId: string) => ['crm', 'connection', organizationId] as const,
  status: (organizationId: string) => ['crm', 'status', organizationId] as const,
  log: (query: CrmLogQuery) => ['crm', 'log', query] as const,
  events: (query: CrmEventsQuery) => ['crm', 'events', query] as const,
  childEvents: (childId: string) => ['crm', 'child-events', childId] as const,
};

/** Интеграция с CRM (ТЗ 2.4.4–2.4.5, фаза B12). Секреты API не возвращает. */
export const integrationsApi = {
  async getConnection(organizationId: string) {
    return (await http.get<CrmConnectionView>('/integrations/crm', { params: { organizationId } }))
      .data;
  },
  async updateConnection(body: CrmConnectionUpdate) {
    return (await http.put<CrmConnectionView>('/integrations/crm', body)).data;
  },
  async check(organizationId: string) {
    return (await http.post<CrmCheckResult>('/integrations/crm/check', { organizationId })).data;
  },
  /** Секрет показывается один раз — результат не кэшируется в Query. */
  async rotateWebhookSecret(organizationId: string) {
    return (
      await http.post<CrmWebhookSecretResult>('/integrations/crm/webhook-secret', {
        organizationId,
      })
    ).data;
  },
  async status(organizationId: string) {
    return (
      await http.get<CrmStatusView>('/integrations/crm/status', { params: { organizationId } })
    ).data;
  },
  async log(query: CrmLogQuery) {
    return (
      await http.get<Paginated<CrmLogEntryView>>('/integrations/crm/log', { params: clean(query) })
    ).data;
  },
  async events(query: CrmEventsQuery) {
    return (
      await http.get<Paginated<CrmEventView>>('/integrations/crm/events', {
        params: clean(query),
      })
    ).data;
  },
  async retry(eventId: string) {
    return (await http.post<CrmEventView>(`/integrations/crm/events/${eventId}/retry`)).data;
  },
  async bulkPreview(body: { kind: CrmBulkKind; childIds: string[] }) {
    return (await http.post<CrmBulkPreview>('/integrations/crm/bulk/preview', body)).data;
  },
  async bulkSend(body: {
    kind: CrmBulkKind;
    childIds: string[];
    requestKey: string;
    confirm: true;
    comment?: string;
  }) {
    return (await http.post<CrmBulkResult>('/integrations/crm/bulk/send', body)).data;
  },
  async childEvents(childId: string) {
    return (await http.get<CrmEventView[]>(`/children/${childId}/crm/events`)).data;
  },
  async childAction(childId: string, kind: CrmActionKind, body: CrmActionInput) {
    return (
      await http.post<CrmActionResult>(
        `/children/${childId}/crm/${kind.toLowerCase()}`,
        clean(body),
      )
    ).data;
  },
};
