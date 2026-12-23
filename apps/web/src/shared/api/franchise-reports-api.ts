import type {
  FranchiseReportDetailView,
  FranchiseReportPeriodicity,
  FranchiseReportSettingsView,
  FranchiseReportStatus,
  FranchiseReportsSummaryView,
  FranchiseReportTypeView,
  FranchiseReportView,
  FranchiseRestrictionView,
  Paginated,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface ReportListQuery {
  organizationId?: string | undefined;
  typeId?: string | undefined;
  status?: FranchiseReportStatus | undefined;
  overdue?: boolean | undefined;
  hqOverdue?: boolean | undefined;
  /** Первый день периода (`YYYY-MM-DD`). */
  periodFrom?: string | undefined;
  periodTo?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface ReportTypeInput {
  name: string;
  description?: string | null;
  periodicity: FranchiseReportPeriodicity;
  dueDay?: number | null;
  mandatory: boolean;
  minFiles: number;
}

export interface ReportTypeUpdateInput {
  name?: string;
  description?: string | null;
  dueDay?: number;
  mandatory?: boolean;
  minFiles?: number;
  active?: boolean;
}

export interface ReportCreateInput {
  organizationId: string;
  typeId: string;
  periodStart: string;
  dueDate?: string;
  responsibleUserId?: string | null;
}

export type ReportSettingsInput = Omit<
  FranchiseReportSettingsView,
  'updatedAt' | 'hqDefaultResponsibleUserId' | 'hqEscalationUserId'
>;

/** API отчётности франчайзи и ограниченного режима (ТЗ 2.5.12, 2.5.18). Права, область и состояние проверяет сервер. */
export const franchiseReportsApi = {
  async listTypes() {
    return (await http.get<FranchiseReportTypeView[]>('/franchise/report-types')).data;
  },
  async createType(body: ReportTypeInput) {
    return (await http.post<FranchiseReportTypeView>('/franchise/report-types', body)).data;
  },
  async updateType(id: string, body: ReportTypeUpdateInput) {
    return (await http.patch<FranchiseReportTypeView>(`/franchise/report-types/${id}`, body)).data;
  },
  async getSettings() {
    return (await http.get<FranchiseReportSettingsView>('/franchise/report-settings')).data;
  },
  async updateSettings(body: Partial<ReportSettingsInput>) {
    return (await http.put<FranchiseReportSettingsView>('/franchise/report-settings', body)).data;
  },

  async list(query: ReportListQuery) {
    return (
      await http.get<Paginated<FranchiseReportView>>('/franchise/reports', {
        params: clean(query),
      })
    ).data;
  },
  async summary(organizationId?: string) {
    return (
      await http.get<FranchiseReportsSummaryView>('/franchise/reports/summary', {
        params: clean({ organizationId }),
      })
    ).data;
  },
  async create(body: ReportCreateInput) {
    return (await http.post<FranchiseReportView>('/franchise/reports', body)).data;
  },
  async get(id: string) {
    return (await http.get<FranchiseReportDetailView>(`/franchise/reports/${id}`)).data;
  },
  async setResponsible(id: string, responsibleUserId: string | null) {
    return (
      await http.patch<FranchiseReportDetailView>(`/franchise/reports/${id}`, {
        responsibleUserId,
      })
    ).data;
  },
  async uploadFile(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post(`/franchise/reports/${id}/files`, form)).data;
  },
  async removeFile(id: string, fileId: string) {
    await http.delete(`/franchise/reports/${id}/files/${fileId}`);
  },
  /** Файл отчёта — приватный, скачивается через API с авторизацией. */
  async downloadFile(id: string, fileId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/franchise/reports/${id}/files/${fileId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },
  async comment(id: string, comment: string) {
    return (
      await http.post<FranchiseReportDetailView>(`/franchise/reports/${id}/comments`, { comment })
    ).data;
  },
  async submit(id: string) {
    return (await http.post<FranchiseReportDetailView>(`/franchise/reports/${id}/submit`)).data;
  },
  async startReview(id: string) {
    return (await http.post<FranchiseReportDetailView>(`/franchise/reports/${id}/start-review`))
      .data;
  },
  async returnForRevision(id: string, comment: string) {
    return (
      await http.post<FranchiseReportDetailView>(`/franchise/reports/${id}/return`, { comment })
    ).data;
  },
  async accept(id: string, comment?: string) {
    return (
      await http.post<FranchiseReportDetailView>(`/franchise/reports/${id}/accept`, {
        ...(comment ? { comment } : {}),
      })
    ).data;
  },

  async restriction(organizationId: string) {
    return (
      await http.get<FranchiseRestrictionView>(
        `/franchise/organizations/${organizationId}/restriction`,
      )
    ).data;
  },
  async grantOverride(organizationId: string, body: { reason: string; validUntil: string }) {
    return (
      await http.post(`/franchise/organizations/${organizationId}/restriction/overrides`, body)
    ).data;
  },
  async revokeOverride(organizationId: string, overrideId: string, reason: string) {
    return (
      await http.post(
        `/franchise/organizations/${organizationId}/restriction/overrides/${overrideId}/revoke`,
        { reason },
      )
    ).data;
  },
};
