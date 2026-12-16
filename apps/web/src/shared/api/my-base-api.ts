import type {
  ChildStatus,
  ClientCareSettingsView,
  ClientWorkEventActionResult,
  ClientWorkEventStatus,
  ClientWorkGenerationResult,
  ContactType,
  MyBaseCounters,
  MyBaseEventList,
  MyBaseList,
  MyBaseSection,
  NpsResponseView,
  RiskReason,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Область «Моей базы»: `adminId` — другой администратор или `all` (только `client_work.analytics.read`). */
export interface MyBaseScopeQuery {
  organizationId?: string;
  branchId?: string;
  adminId?: string;
}

export interface MyBaseListQuery extends MyBaseScopeQuery {
  groupId?: string;
  childStatus?: ChildStatus;
  riskReason?: RiskReason | 'ANY';
  workStatusId?: string;
  overdueAction?: boolean;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface MyBaseEventsQuery extends MyBaseScopeQuery {
  section: MyBaseSection;
  status?: ClientWorkEventStatus | 'ALL';
  page?: number;
  pageSize?: number;
}

export interface CompleteEventInput {
  type: ContactType;
  contactedAt: string;
  result: string;
  comment?: string;
  nextAction?: string;
  nextActionAt?: string;
}

export interface EventCrmActionInput {
  requestKey: string;
  parentId?: string;
  comment?: string;
}

export interface NpsInput {
  requestKey: string;
  score: number;
  comment?: string;
  parentId?: string;
  eventId?: string;
}

export type ClientCareSettingsInput = Omit<ClientCareSettingsView, 'organizationId'>;

export interface ClientWorkRunResult extends ClientWorkGenerationResult {
  /** Создано действий «Сообщить результат родителю». */
  followUps: number;
}

export const myBaseKeys = {
  all: ['my-base'] as const,
  list: (q: MyBaseListQuery) => ['my-base', 'list', q] as const,
  counters: (q: MyBaseScopeQuery) => ['my-base', 'counters', q] as const,
  events: (q: MyBaseEventsQuery) => ['my-base', 'events', q] as const,
  nps: (childId: string) => ['my-base', 'nps', childId] as const,
  careSettings: (organizationId: string) => ['client-care-settings', organizationId] as const,
};

/** «Моя база» администратора (ТЗ 2.4.2, фаза B10). Контракт — `@izumrud/shared/client-work`. */
export const myBaseApi = {
  async list(query: MyBaseListQuery) {
    return (
      await http.get<MyBaseList>('/client-work/my-base', {
        params: clean({
          ...query,
          overdueAction: query.overdueAction ? 'true' : undefined,
        }),
      })
    ).data;
  },
  async counters(query: MyBaseScopeQuery) {
    return (
      await http.get<MyBaseCounters>('/client-work/my-base/counters', { params: clean(query) })
    ).data;
  },
  async events(query: MyBaseEventsQuery) {
    return (
      await http.get<MyBaseEventList>('/client-work/my-base/events', { params: clean(query) })
    ).data;
  },
  async complete(eventId: string, body: CompleteEventInput) {
    return (
      await http.post<ClientWorkEventActionResult>(
        `/client-work/events/${eventId}/complete`,
        clean(body),
      )
    ).data;
  },
  async dismiss(eventId: string) {
    return (await http.post<ClientWorkEventActionResult>(`/client-work/events/${eventId}/dismiss`))
      .data;
  },
  async congratulate(eventId: string, body: EventCrmActionInput) {
    return (
      await http.post<ClientWorkEventActionResult>(
        `/client-work/events/${eventId}/congratulate`,
        clean(body),
      )
    ).data;
  },
  async npsSurvey(eventId: string, body: EventCrmActionInput) {
    return (
      await http.post<ClientWorkEventActionResult>(
        `/client-work/events/${eventId}/nps-survey`,
        clean(body),
      )
    ).data;
  },
  async listNps(childId: string) {
    return (await http.get<NpsResponseView[]>(`/children/${childId}/nps`)).data;
  },
  async recordNps(childId: string, body: NpsInput) {
    return (await http.post<NpsResponseView>(`/children/${childId}/nps`, clean(body))).data;
  },
  async careSettings(organizationId: string) {
    return (
      await http.get<ClientCareSettingsView>(
        `/organizations/${organizationId}/client-care-settings`,
      )
    ).data;
  },
  async updateCareSettings(organizationId: string, body: ClientCareSettingsInput) {
    return (
      await http.put<ClientCareSettingsView>(
        `/organizations/${organizationId}/client-care-settings`,
        body,
      )
    ).data;
  },
  async runEvents(organizationId: string) {
    return (
      await http.post<ClientWorkRunResult>(
        `/organizations/${organizationId}/client-work/events/run`,
      )
    ).data;
  },
};
