import type {
  AppealMessageView,
  AppealStatus,
  AppealView,
  AttachmentView,
  FranchiseOverviewView,
  NetworkBranchType,
  NetworkOverview,
  Paginated,
  RecommendationStatus,
  RecommendationView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface NetworkOverviewParams {
  from: string;
  to: string;
  organizationId?: string | undefined;
  branchId?: string | undefined;
  city?: string | undefined;
  type?: NetworkBranchType | undefined;
}

export interface ListParams {
  organizationId?: string | undefined;
  status?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface TerritoryView {
  organizationId: string;
  territory: string | null;
  exclusiveZone: boolean;
  attachments: AttachmentView[];
  note: string;
}

/** Файлы вкладок карточки: владелец определяет путь (рекомендация, обращение, территория). */
export type AttachmentOwner =
  | { kind: 'recommendation'; id: string }
  | { kind: 'appeal'; id: string }
  | { kind: 'territory'; id: string };

function filesBase(o: AttachmentOwner): string {
  if (o.kind === 'recommendation') return `/franchise/recommendations/${o.id}/files`;
  if (o.kind === 'appeal') return `/franchise/appeals/${o.id}/files`;
  return `/franchise/organizations/${o.id}/territory/files`;
}

/**
 * Контроль сети, обзор карточки, рекомендации ГО, обращения и «Территория» (ТЗ 2.5.11–2.5.13; ADR-075, ADR-076).
 * Права и область данных проверяет сервер.
 */
export const franchiseNetworkApi = {
  async networkOverview(params: NetworkOverviewParams) {
    return (
      await http.get<NetworkOverview>('/franchise/network/overview', { params: clean(params) })
    ).data;
  },
  async organizationOverview(organizationId: string, params: { from?: string; to?: string } = {}) {
    return (
      await http.get<FranchiseOverviewView>(`/franchise/organizations/${organizationId}/overview`, {
        params: clean(params),
      })
    ).data;
  },

  // рекомендации
  async listRecommendations(params: ListParams) {
    return (
      await http.get<Paginated<RecommendationView>>('/franchise/recommendations', {
        params: clean(params),
      })
    ).data;
  },
  async getRecommendation(id: string) {
    return (await http.get<RecommendationView>(`/franchise/recommendations/${id}`)).data;
  },
  async createRecommendation(body: {
    organizationId: string;
    title: string;
    body: string;
    dueAt?: string;
    requestKey: string;
  }) {
    return (await http.post<RecommendationView>('/franchise/recommendations', clean(body))).data;
  },
  async respondRecommendation(
    id: string,
    body: { status: Exclude<RecommendationStatus, 'NOT_ANSWERED'>; comment?: string },
  ) {
    return (
      await http.post<RecommendationView>(`/franchise/recommendations/${id}/respond`, clean(body))
    ).data;
  },
  async withdrawRecommendation(id: string, comment?: string) {
    return (
      await http.post<RecommendationView>(
        `/franchise/recommendations/${id}/withdraw`,
        clean({ comment }),
      )
    ).data;
  },

  // обращения
  async listAppeals(params: ListParams) {
    return (await http.get<Paginated<AppealView>>('/franchise/appeals', { params: clean(params) }))
      .data;
  },
  async getAppeal(id: string) {
    return (await http.get<AppealView>(`/franchise/appeals/${id}`)).data;
  },
  async createAppeal(body: {
    organizationId: string;
    subject: string;
    body: string;
    requestKey: string;
  }) {
    return (await http.post<AppealView>('/franchise/appeals', body)).data;
  },
  async addAppealMessage(id: string, body: { body?: string; status?: AppealStatus }) {
    return (await http.post<AppealView>(`/franchise/appeals/${id}/messages`, clean(body))).data;
  },

  // территория
  async territory(organizationId: string) {
    return (await http.get<TerritoryView>(`/franchise/organizations/${organizationId}/territory`))
      .data;
  },

  // файлы
  async uploadFile(owner: AttachmentOwner, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post<AttachmentView>(filesBase(owner), form)).data;
  },
  async removeTerritoryFile(organizationId: string, fileId: string) {
    await http.delete(`/franchise/organizations/${organizationId}/territory/files/${fileId}`);
  },
  async downloadFile(owner: AttachmentOwner, fileId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`${filesBase(owner)}/${fileId}/download`, { responseType: 'blob' })
    ).data;
  },
};

export type { AppealMessageView };
