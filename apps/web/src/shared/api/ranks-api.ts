import type {
  Paginated,
  RankApplicationDetail,
  RankApplicationStatus,
  RankApplicationView,
  RankChildOption,
  RankChildSearchScope,
  RankDocumentKind,
  RankDocumentPreview,
  RankOverrides,
} from '@izumrud/shared';
import { http } from './http';

export interface RankApplicationListQuery {
  status?: RankApplicationStatus;
  branchId?: string;
  coachId?: string;
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

/** Позиция заявки в теле создания/правки черновика (контракт RankItemInputDto). */
export interface RankItemInput {
  childId: string;
  competitionName?: string;
  competitionDate?: string;
  result?: string;
  requestedRank?: string;
  notes?: string;
}

export interface RankDecisionInput {
  outcome: 'RANK_ASSIGNED' | 'REJECTED';
  assignedRank?: string;
  decidedOn?: string;
  comment?: string;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

const base = (id: string) => `/ranks/applications/${id}`;

/** Заявки на разряды (ТЗ 2.3.6–2.3.7). Поля в PATCH/PUT — «ключ из белого списка → строка». */
export const ranksApi = {
  async list(query: RankApplicationListQuery) {
    return (
      await http.get<Paginated<RankApplicationView>>('/ranks/applications', {
        params: clean(query),
      })
    ).data;
  },
  async get(id: string) {
    return (await http.get<RankApplicationDetail>(base(id))).data;
  },
  async searchChildren(query: { scope: RankChildSearchScope; q?: string; limit?: number }) {
    return (await http.get<RankChildOption[]>('/ranks/children-search', { params: clean(query) }))
      .data;
  },
  async create(body: {
    branchId?: string;
    note?: string;
    items?: RankItemInput[];
    requestKey?: string;
  }) {
    return (await http.post<RankApplicationDetail>('/ranks/applications', body)).data;
  },
  async update(id: string, body: { note?: string; items?: RankItemInput[] }) {
    return (await http.patch<RankApplicationDetail>(base(id), body)).data;
  },
  async submit(id: string) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/submit`)).data;
  },
  async startReview(id: string) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/start-review`)).data;
  },
  async returnToDraft(id: string, reason: string) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/return`, { reason })).data;
  },
  async saveFields(
    id: string,
    body: { application?: RankOverrides; items?: { itemId: string; fields: RankOverrides }[] },
  ) {
    return (await http.put<RankApplicationDetail>(`${base(id)}/document-fields`, body)).data;
  },
  async preview(id: string, itemId: string, fields: Record<string, string>) {
    return (await http.post<RankDocumentPreview>(`${base(id)}/items/${itemId}/preview`, { fields }))
      .data;
  },
  async generate(
    id: string,
    itemId: string,
    body: { fields?: Record<string, string>; allowMissing?: boolean },
  ) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/items/${itemId}/documents`, body))
      .data;
  },
  async documentBlob(id: string, itemId: string, kind: RankDocumentKind, inline: boolean) {
    return (
      await http.get<Blob>(`${base(id)}/items/${itemId}/documents/${kind}/content`, {
        params: inline ? { inline: 'true' } : undefined,
        responseType: 'blob',
      })
    ).data;
  },
  async file(id: string) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/file`)).data;
  },
  async decide(id: string, itemId: string, body: RankDecisionInput) {
    return (await http.post<RankApplicationDetail>(`${base(id)}/items/${itemId}/decision`, body))
      .data;
  },
};
