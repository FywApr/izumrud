import type {
  DepartmentView,
  EmployeeAbsenceKind,
  EmployeeAbsenceView,
  EmployeeAchievementKind,
  EmployeeAchievementView,
  EmployeeAssignmentView,
  EmployeeCommentView,
  EmployeeDetailView,
  EmployeeDocumentType,
  EmployeeDocumentView,
  EmployeeDocumentsResponse,
  EmployeeHrSettingsView,
  EmployeeDocumentStatus,
  EmployeeSortField,
  EmployeeStatus,
  EmployeeWorkFormat,
  EmployeeSummaryView,
  EmployeeWorkScheduleView,
  EmployeesAnalyticsView,
  Paginated,
  PositionView,
  WeeklyPatternDay,
} from '@izumrud/shared';
import { http } from './http';

export interface EmployeeListQuery {
  search?: string;
  branchId?: string;
  departmentId?: string;
  positionId?: string;
  managerId?: string;
  roleCode?: string;
  status?: EmployeeStatus;
  workFormat?: EmployeeWorkFormat;
  hasSchedule?: boolean;
  documentStatus?: EmployeeDocumentStatus;
  hasAccess?: boolean;
  sort?: EmployeeSortField;
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface CreateEmployeeInput {
  lastName: string;
  firstName: string;
  middleName?: string;
  personnelNumber?: string;
  phone?: string;
  email?: string;
  birthDate?: string;
  workFormat?: EmployeeWorkFormat;
  hiredOn: string;
  branchId: string;
  departmentId?: string;
  positionId: string;
  managerEmployeeId?: string;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface AssignmentInput {
  branchId: string;
  departmentId?: string | null;
  positionId: string;
  managerEmployeeId?: string | null;
  isPrimary?: boolean;
  validFrom: string;
  reason?: string;
}

export interface DocumentUploadInput {
  type: EmployeeDocumentType;
  title?: string;
  issuedOn?: string;
  validUntil?: string;
  file: File;
}

export interface AbsenceInput {
  kind: EmployeeAbsenceKind;
  dateFrom: string;
  dateTo: string;
  basis?: string;
  comment?: string;
}

export interface AchievementInput {
  kind: EmployeeAchievementKind;
  title: string;
  year?: number;
  description?: string;
}

/** API модуля «Сотрудники» (ТЗ 2.3.1–2.3.3). Права и область данных проверяет сервер. */
export const employeesApi = {
  async list(query: EmployeeListQuery): Promise<Paginated<EmployeeSummaryView>> {
    return (await http.get<Paginated<EmployeeSummaryView>>('/employees', { params: clean(query) }))
      .data;
  },
  async get(id: string): Promise<EmployeeDetailView> {
    return (await http.get<EmployeeDetailView>(`/employees/${id}`)).data;
  },
  async create(body: CreateEmployeeInput): Promise<EmployeeDetailView> {
    return (await http.post<EmployeeDetailView>('/employees', body)).data;
  },
  async update(
    id: string,
    body: Record<string, string | null | undefined>,
  ): Promise<EmployeeDetailView> {
    return (await http.patch<EmployeeDetailView>(`/employees/${id}`, body)).data;
  },
  async dismiss(
    id: string,
    body: { dismissedOn: string; reason?: string },
  ): Promise<EmployeeDetailView> {
    return (await http.post<EmployeeDetailView>(`/employees/${id}/dismiss`, body)).data;
  },
  async uploadPhoto(id: string, file: File): Promise<EmployeeDetailView> {
    const form = new FormData();
    form.append('file', file);
    return (await http.put<EmployeeDetailView>(`/employees/${id}/photo`, form)).data;
  },
  async photoBlob(id: string): Promise<Blob> {
    return (await http.get<Blob>(`/employees/${id}/photo`, { responseType: 'blob' })).data;
  },
  // Назначения
  async assignments(id: string): Promise<EmployeeAssignmentView[]> {
    return (await http.get<EmployeeAssignmentView[]>(`/employees/${id}/assignments`)).data;
  },
  async createAssignment(id: string, body: AssignmentInput): Promise<EmployeeAssignmentView> {
    return (await http.post<EmployeeAssignmentView>(`/employees/${id}/assignments`, body)).data;
  },
  async endAssignment(
    id: string,
    assignmentId: string,
    body: { validTo: string; reason?: string },
  ): Promise<EmployeeAssignmentView> {
    return (
      await http.post<EmployeeAssignmentView>(
        `/employees/${id}/assignments/${assignmentId}/end`,
        body,
      )
    ).data;
  },
  // График
  async schedules(id: string): Promise<EmployeeWorkScheduleView[]> {
    return (await http.get<EmployeeWorkScheduleView[]>(`/employees/${id}/work-schedules`)).data;
  },
  async createSchedule(
    id: string,
    body: { validFrom: string; weeklyPattern: WeeklyPatternDay[]; plannedHoursPerMonth?: string },
  ): Promise<EmployeeWorkScheduleView[]> {
    return (await http.post<EmployeeWorkScheduleView[]>(`/employees/${id}/work-schedules`, body))
      .data;
  },
  // Комментарии
  async comments(id: string): Promise<EmployeeCommentView[]> {
    return (await http.get<EmployeeCommentView[]>(`/employees/${id}/comments`)).data;
  },
  async addComment(id: string, text: string): Promise<EmployeeCommentView> {
    return (await http.post<EmployeeCommentView>(`/employees/${id}/comments`, { text })).data;
  },
  // Регалии
  async achievements(id: string, includeArchived = false): Promise<EmployeeAchievementView[]> {
    return (
      await http.get<EmployeeAchievementView[]>(`/employees/${id}/achievements`, {
        params: includeArchived ? { includeArchived: 'true' } : undefined,
      })
    ).data;
  },
  async addAchievement(id: string, body: AchievementInput): Promise<EmployeeAchievementView> {
    return (await http.post<EmployeeAchievementView>(`/employees/${id}/achievements`, body)).data;
  },
  async archiveAchievement(id: string, achievementId: string): Promise<void> {
    await http.post(`/employees/${id}/achievements/${achievementId}/archive`);
  },
  // Документы
  async documents(id: string, includeArchived = false): Promise<EmployeeDocumentsResponse> {
    return (
      await http.get<EmployeeDocumentsResponse>(`/employees/${id}/documents`, {
        params: includeArchived ? { includeArchived: 'true' } : undefined,
      })
    ).data;
  },
  async uploadDocument(id: string, input: DocumentUploadInput): Promise<EmployeeDocumentView> {
    const form = new FormData();
    form.append('type', input.type);
    if (input.title) form.append('title', input.title);
    if (input.issuedOn) form.append('issuedOn', input.issuedOn);
    if (input.validUntil) form.append('validUntil', input.validUntil);
    form.append('file', input.file);
    return (await http.post<EmployeeDocumentView>(`/employees/${id}/documents`, form)).data;
  },
  async verifyDocument(
    id: string,
    documentId: string,
    status: 'VERIFIED' | 'REJECTED',
  ): Promise<EmployeeDocumentView> {
    return (
      await http.post<EmployeeDocumentView>(`/employees/${id}/documents/${documentId}/verify`, {
        status,
      })
    ).data;
  },
  async archiveDocument(id: string, documentId: string): Promise<EmployeeDocumentView> {
    return (
      await http.post<EmployeeDocumentView>(`/employees/${id}/documents/${documentId}/archive`)
    ).data;
  },
  async documentBlob(id: string, documentId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/employees/${id}/documents/${documentId}/content`, {
        responseType: 'blob',
      })
    ).data;
  },
  // Отсутствия
  async absences(id: string): Promise<EmployeeAbsenceView[]> {
    return (await http.get<EmployeeAbsenceView[]>(`/employees/${id}/absences`)).data;
  },
  async createAbsence(id: string, body: AbsenceInput): Promise<EmployeeAbsenceView> {
    return (await http.post<EmployeeAbsenceView>(`/employees/${id}/absences`, body)).data;
  },
  async decideAbsence(
    id: string,
    absenceId: string,
    body: { decision: 'APPROVED' | 'REJECTED'; comment?: string },
  ): Promise<EmployeeAbsenceView> {
    return (
      await http.post<EmployeeAbsenceView>(`/employees/${id}/absences/${absenceId}/decision`, body)
    ).data;
  },
  async cancelAbsence(
    id: string,
    absenceId: string,
    comment?: string,
  ): Promise<EmployeeAbsenceView> {
    return (
      await http.post<EmployeeAbsenceView>(`/employees/${id}/absences/${absenceId}/cancel`, {
        comment,
      })
    ).data;
  },
  async attachAbsenceDocument(
    id: string,
    absenceId: string,
    file: File,
  ): Promise<EmployeeAbsenceView> {
    const form = new FormData();
    form.append('file', file);
    return (
      await http.post<EmployeeAbsenceView>(`/employees/${id}/absences/${absenceId}/document`, form)
    ).data;
  },
  async absenceDocumentBlob(id: string, absenceId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/employees/${id}/absences/${absenceId}/document`, {
        responseType: 'blob',
      })
    ).data;
  },
  // Справочники и настройки
  async departments(
    status?: 'ACTIVE' | 'ARCHIVED',
    organizationId?: string,
  ): Promise<DepartmentView[]> {
    return (
      await http.get<DepartmentView[]>('/departments', {
        params: clean({ status, organizationId }),
      })
    ).data;
  },
  async createDepartment(body: {
    name: string;
    parentId?: string;
    organizationId?: string;
  }): Promise<DepartmentView> {
    return (await http.post<DepartmentView>('/departments', body)).data;
  },
  async updateDepartment(
    id: string,
    body: { name?: string; parentId?: string | null; status?: 'ACTIVE' | 'ARCHIVED' },
  ): Promise<DepartmentView> {
    return (await http.patch<DepartmentView>(`/departments/${id}`, body)).data;
  },
  async positions(
    status?: 'ACTIVE' | 'ARCHIVED',
    organizationId?: string,
  ): Promise<PositionView[]> {
    return (
      await http.get<PositionView[]>('/positions', { params: clean({ status, organizationId }) })
    ).data;
  },
  async createPosition(body: { name: string; organizationId?: string }): Promise<PositionView> {
    return (await http.post<PositionView>('/positions', body)).data;
  },
  async updatePosition(
    id: string,
    body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' },
  ): Promise<PositionView> {
    return (await http.patch<PositionView>(`/positions/${id}`, body)).data;
  },
  async hrSettings(organizationId?: string): Promise<EmployeeHrSettingsView> {
    return (
      await http.get<EmployeeHrSettingsView>('/employees/settings', {
        params: clean({ organizationId }),
      })
    ).data;
  },
  async updateHrSettings(body: {
    documentExpiringDays: number;
    organizationId?: string;
  }): Promise<EmployeeHrSettingsView> {
    return (await http.put<EmployeeHrSettingsView>('/employees/settings', body)).data;
  },
  async analytics(query: {
    from?: string;
    to?: string;
    branchId?: string;
  }): Promise<EmployeesAnalyticsView> {
    return (
      await http.get<EmployeesAnalyticsView>('/employees/analytics', { params: clean(query) })
    ).data;
  },
};
