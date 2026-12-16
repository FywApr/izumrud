import type {
  ChildLifecycleView,
  ExpulsionLeaveReasonsView,
  LeaveReasonSource,
  LeaveReasonView,
  LeaveReport,
  LifecycleEventType,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(
      ([, v]) => v !== undefined && v !== null && v !== '' && v !== false,
    ),
  );

export interface LifecycleQuery {
  page?: number;
  pageSize?: number;
  order?: 'asc' | 'desc';
  types?: LifecycleEventType[];
}

export interface RecordLeaveReasonInput {
  expulsionId: string;
  source: LeaveReasonSource;
  reasonId?: string;
  comment?: string;
  contactId?: string;
  requestKey?: string;
}

export interface LeaveReportQuery {
  from: string;
  to: string;
  organizationId?: string;
  branchId?: string;
  adminId?: string;
  reasonId?: string;
  mismatchOnly?: boolean;
  page?: number;
  pageSize?: number;
}

/** Ключ повтора формы причины ухода (сервер: `^[A-Za-z0-9._:-]{8,80}$`). */
export function newLeaveReasonKey(): string {
  return `lr:${crypto.randomUUID()}`;
}

/** Жизненный цикл ребёнка и причины ухода (ТЗ 2.4.1, 2.5.3; ADR-059). Права проверяет сервер. */
export const lifecycleApi = {
  async timeline(childId: string, q: LifecycleQuery = {}) {
    const { types, ...rest } = q;
    return (
      await http.get<ChildLifecycleView>(`/children/${childId}/lifecycle`, {
        params: clean({ ...rest, types: types?.length ? types.join(',') : undefined }),
      })
    ).data;
  },
  async childReasons(childId: string) {
    return (await http.get<ExpulsionLeaveReasonsView[]>(`/children/${childId}/leave-reasons`)).data;
  },
  async recordReason(childId: string, body: RecordLeaveReasonInput) {
    return (
      await http.post<ExpulsionLeaveReasonsView>(`/children/${childId}/leave-reasons`, clean(body))
    ).data;
  },
};

export const leaveReasonsApi = {
  async list(organizationId: string, includeInactive = false) {
    return (
      await http.get<LeaveReasonView[]>('/leave-reasons', {
        params: clean({ organizationId, includeInactive }),
      })
    ).data;
  },
  async create(body: { organizationId: string; name: string; sortOrder?: number }) {
    return (await http.post<LeaveReasonView>('/leave-reasons', body)).data;
  },
  async update(id: string, body: { name?: string; active?: boolean; sortOrder?: number }) {
    return (await http.patch<LeaveReasonView>(`/leave-reasons/${id}`, body)).data;
  },
  async report(q: LeaveReportQuery) {
    return (await http.get<LeaveReport>('/leave-reasons/report', { params: clean(q) })).data;
  },
};
