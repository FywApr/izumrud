import type {
  SubstitutionDetail,
  SubstitutionListResponse,
  SubstitutionDisplayStatus,
  SubstitutionView,
} from '@izumrud/shared';
import { http } from './http';

export interface SubstitutionListQuery {
  status?: SubstitutionDisplayStatus;
  branchId?: string;
  coachId?: string;
  from?: string;
  to?: string;
  lessonId?: string;
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Замены тренеров (ТЗ 2.3.5). Суммы замены не передаются (Q-PAY-04). */
export const substitutionsApi = {
  async list(query: SubstitutionListQuery) {
    return (
      await http.get<SubstitutionListResponse>('/schedule/substitutions', {
        params: clean(query),
      })
    ).data;
  },
  async get(id: string) {
    return (await http.get<SubstitutionDetail>(`/schedule/substitutions/${id}`)).data;
  },
  async create(
    lessonId: string,
    body: { substituteCoachId: string; basis: string; requestKey?: string },
  ) {
    return (await http.post<SubstitutionView>(`/schedule/lessons/${lessonId}/substitution`, body))
      .data;
  },
  async confirmAsSubstitute(id: string) {
    return (await http.post<SubstitutionView>(`/schedule/substitutions/${id}/confirm-substitute`))
      .data;
  },
  async confirmAsMethodist(id: string) {
    return (await http.post<SubstitutionView>(`/schedule/substitutions/${id}/confirm-methodist`))
      .data;
  },
  async cancel(id: string, reason: string) {
    return (await http.post<SubstitutionView>(`/schedule/substitutions/${id}/cancel`, { reason }))
      .data;
  },
};
