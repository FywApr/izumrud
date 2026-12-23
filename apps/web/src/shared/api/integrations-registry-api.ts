import type {
  ApiClientIssued,
  ApiClientScope,
  ApiClientView,
  Paginated,
  QueueMonitorView,
  RegistryCheckResult,
  RegistryEntryView,
  RegistryLogRow,
  RegistryProvider,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface RegistryUpdateInput {
  organizationId: string;
  baseUrl?: string | null;
  settings?: Record<string, string | number | boolean>;
  /** Только запись: API секреты не возвращает. */
  secrets?: Record<string, string>;
  clearSecretKeys?: string[];
  enabled?: boolean;
}

export interface RegistryLogParams {
  organizationId?: string | undefined;
  provider?: RegistryProvider | undefined;
  status?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface FailedJobView {
  id: string | null;
  name: string;
  attemptsMade: number;
  failedReason: string;
  failedAt: string | null;
}

export const registryKeys = {
  all: ['integrations-registry'] as const,
  list: (organizationId: string) => ['integrations-registry', 'list', organizationId] as const,
  log: (p: RegistryLogParams) => ['integrations-registry', 'log', p] as const,
  queues: ['integrations-registry', 'queues'] as const,
  failed: (queue: string) => ['integrations-registry', 'failed', queue] as const,
  apiClients: (organizationId: string) => ['api-clients', organizationId] as const,
};

/** Единый реестр интеграций и мониторинг очередей (ТЗ 2.5.15; ADR-074). Секреты API не возвращает. */
export const registryApi = {
  async list(organizationId: string) {
    return (
      await http.get<RegistryEntryView[]>('/integrations/registry', { params: { organizationId } })
    ).data;
  },
  async update(provider: RegistryProvider, body: RegistryUpdateInput) {
    return (await http.put<RegistryEntryView>(`/integrations/registry/${provider}`, body)).data;
  },
  async check(provider: RegistryProvider, organizationId: string) {
    return (
      await http.post<RegistryCheckResult>(`/integrations/registry/${provider}/check`, {
        organizationId,
      })
    ).data;
  },
  async log(params: RegistryLogParams) {
    return (
      await http.get<Paginated<RegistryLogRow>>('/integrations/registry/log', {
        params: clean(params),
      })
    ).data;
  },
  async retryEvent(eventId: string) {
    return (await http.post<unknown>(`/integrations/registry/events/${eventId}/retry`)).data;
  },
  async queues() {
    return (await http.get<QueueMonitorView>('/integrations/registry/queues')).data;
  },
  async failedJobs(queue: string) {
    return (await http.get<FailedJobView[]>(`/integrations/registry/queues/${queue}/failed`)).data;
  },
  async retryJob(queue: string, jobId: string) {
    return (
      await http.post<unknown>(
        `/integrations/registry/queues/${queue}/jobs/${encodeURIComponent(jobId)}/retry`,
      )
    ).data;
  },
};

/** Ключи внешнего API франчайзи (ТЗ 2.5.10; ADR-078). Токен возвращается один раз. */
export const apiClientsApi = {
  async list(organizationId: string) {
    return (
      await http.get<ApiClientView[]>('/integrations/api-clients', { params: { organizationId } })
    ).data;
  },
  async issue(body: {
    organizationId: string;
    name: string;
    scopes: ApiClientScope[];
    expiresAt?: string;
  }) {
    return (await http.post<ApiClientIssued>('/integrations/api-clients', clean(body))).data;
  },
  async rotate(id: string) {
    return (await http.post<ApiClientIssued>(`/integrations/api-clients/${id}/rotate`)).data;
  },
  async revoke(id: string) {
    return (await http.delete<ApiClientView>(`/integrations/api-clients/${id}`)).data;
  },
};
