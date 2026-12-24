import type {
  BranchRef,
  ChildCommentView,
  ChildDetail,
  ChildDocumentType,
  ChildDocumentView,
  ChildDocumentsResponse,
  ChildListItem,
  ChildParentLink,
  ChildStatus,
  CommunicationAudiencePreview,
  ConsentAction,
  ConsentSource,
  ConsentType,
  HistoryEntry,
  OrganizationType,
  Paginated,
  ParentChildLink,
  ParentConsents,
  ParentDetail,
  ParentListItem,
  ParentRelationType,
  PermissionCode,
} from '@izumrud/shared';
import { http } from './http';

/** Удаляет пустые значения, чтобы не засорять URL. */
function params<T extends object>(query: T): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(query).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    ),
  ) as Record<string, string | number>;
}

export interface ChildListQuery {
  page: number;
  pageSize: number;
  search?: string;
  status?: ChildStatus;
  branchId?: string;
  ageFrom?: number;
  ageTo?: number;
  medical?: 'HAS_CLEARANCE' | 'CLEARED' | 'EXPIRING' | 'NONE' | 'SUSPENDED';
  /** ТЗ 2.1.25: фильтр «Пробное занятие». */
  trial?: 'UPCOMING' | 'ANY';
  /** Д4: статус «Пробное» без активной записи на пробное («Не записаны»). */
  trialWithoutBooking?: boolean;
  /** ТЗ 2.1.1: фильтр «Задолженность» (модуль «Финансы»). */
  debt?: 'WITH_DEBT';
  /** У1: только дети моих тренеров (закрепления отдела учёта). */
  mine?: boolean;
  /** Фильтр по текущему рабочему статусу (id из справочника). */
  workStatusId?: string;
  /** Текущий ответственный администратор (user id) — переход из аналитики клиентской работы (ТЗ 2.4.3). */
  responsibleAdminId?: string;
  sortBy?: 'name' | 'birthDate' | 'createdAt' | 'code' | 'status';
  sortOrder?: 'asc' | 'desc';
}

export interface RelationInput {
  relationshipType: ParentRelationType;
  isPrimaryContact?: boolean;
  isLegalRepresentative?: boolean;
}

export interface ParentInput {
  lastName: string;
  firstName: string;
  middleName?: string;
  phone: string;
  whatsappPhone?: string;
  email?: string;
  notes?: string;
}

export interface CreateChildInput {
  lastName: string;
  firstName: string;
  middleName?: string;
  birthDate: string;
  iin?: string;
  status: ChildStatus;
  branchId: string;
  notes?: string;
  comment?: string;
  existingParent?: RelationInput & { parentId: string };
  newParent?: RelationInput & { parent: ParentInput; confirmDuplicate?: boolean };
  confirmDuplicate?: boolean;
}

export interface UpdateChildInput {
  lastName?: string;
  firstName?: string;
  middleName?: string | null;
  birthDate?: string;
  notes?: string | null;
  iin?: string;
  clearIin?: boolean;
}

export interface AvailableBranch {
  id: string;
  name: string;
  organization: { id: string; name: string; type: OrganizationType };
}

export interface StatusHistoryItem {
  id: string;
  previousStatus: ChildStatus | null;
  newStatus: ChildStatus;
  reason: string | null;
  changedAt: string;
  changedBy: { id: string; fullName: string } | null;
}

export const accessBranchesApi = {
  async list(permission: PermissionCode): Promise<AvailableBranch[]> {
    return (await http.get<AvailableBranch[]>('/access/branches', { params: { permission } })).data;
  },
};

export const childrenApi = {
  async list(query: ChildListQuery): Promise<Paginated<ChildListItem>> {
    return (await http.get<Paginated<ChildListItem>>('/children', { params: params(query) })).data;
  },
  /** ИИН передаётся в теле POST-запроса, а не в URL. */
  async searchByIin(iin: string): Promise<ChildListItem[]> {
    return (await http.post<ChildListItem[]>('/children/search/iin', { iin })).data;
  },
  async get(id: string): Promise<ChildDetail> {
    return (await http.get<ChildDetail>(`/children/${id}`)).data;
  },
  async create(input: CreateChildInput): Promise<ChildDetail> {
    return (await http.post<ChildDetail>('/children', input)).data;
  },
  async update(id: string, input: UpdateChildInput): Promise<ChildDetail> {
    return (await http.patch<ChildDetail>(`/children/${id}`, input)).data;
  },
  async changeStatus(id: string, status: ChildStatus, reason: string): Promise<ChildDetail> {
    return (await http.patch<ChildDetail>(`/children/${id}/status`, { status, reason })).data;
  },
  async archive(id: string, reason: string): Promise<ChildDetail> {
    return (await http.post<ChildDetail>(`/children/${id}/archive`, { reason })).data;
  },
  async restore(id: string, reason: string): Promise<ChildDetail> {
    return (await http.post<ChildDetail>(`/children/${id}/restore`, { reason })).data;
  },
  async statusHistory(id: string): Promise<StatusHistoryItem[]> {
    return (await http.get<StatusHistoryItem[]>(`/children/${id}/status-history`)).data;
  },
  async revealIin(id: string): Promise<{ iin: string | null }> {
    return (await http.get<{ iin: string | null }>(`/children/${id}/sensitive/iin`)).data;
  },
  async history(id: string, page: number, pageSize = 20): Promise<Paginated<HistoryEntry>> {
    return (
      await http.get<Paginated<HistoryEntry>>(`/children/${id}/history`, {
        params: { page, pageSize },
      })
    ).data;
  },
  async parents(id: string): Promise<ChildParentLink[]> {
    return (await http.get<ChildParentLink[]>(`/children/${id}/parents`)).data;
  },
  async linkParent(
    id: string,
    parentId: string,
    relation: RelationInput,
  ): Promise<ChildParentLink[]> {
    return (
      await http.post<ChildParentLink[]>(`/children/${id}/parents`, { parentId, ...relation })
    ).data;
  },
  async updateRelation(
    id: string,
    relationId: string,
    relation: Partial<RelationInput>,
  ): Promise<ChildParentLink[]> {
    return (await http.patch<ChildParentLink[]>(`/children/${id}/parents/${relationId}`, relation))
      .data;
  },
  async removeRelation(id: string, relationId: string): Promise<void> {
    await http.delete(`/children/${id}/parents/${relationId}`);
  },
  async uploadPhoto(id: string, file: File): Promise<void> {
    const form = new FormData();
    form.append('file', file);
    await http.post(`/children/${id}/photo`, form);
  },
  /** Фото загружается через API (с авторизацией) и показывается как object URL. */
  async photoBlob(id: string): Promise<Blob> {
    return (await http.get<Blob>(`/children/${id}/photo`, { responseType: 'blob' })).data;
  },
  async comments(id: string): Promise<ChildCommentView[]> {
    return (await http.get<ChildCommentView[]>(`/children/${id}/comments`)).data;
  },
  async addComment(id: string, text: string): Promise<ChildCommentView[]> {
    return (await http.post<ChildCommentView[]>(`/children/${id}/comments`, { text })).data;
  },
  async editComment(id: string, commentId: string, text: string): Promise<ChildCommentView[]> {
    return (await http.patch<ChildCommentView[]>(`/children/${id}/comments/${commentId}`, { text }))
      .data;
  },
  async documents(id: string): Promise<ChildDocumentsResponse> {
    return (await http.get<ChildDocumentsResponse>(`/children/${id}/documents`)).data;
  },
  async uploadDocument(
    id: string,
    input: {
      documentType: ChildDocumentType;
      title?: string;
      issuedAt?: string;
      expiresAt?: string;
      validFrom?: string;
      exemptionFrom?: string;
      exemptionTo?: string;
      comment?: string;
      file: File;
    },
  ): Promise<ChildDocumentView> {
    const form = new FormData();
    form.append('documentType', input.documentType);
    for (const key of [
      'title',
      'issuedAt',
      'expiresAt',
      'validFrom',
      'exemptionFrom',
      'exemptionTo',
      'comment',
    ] as const) {
      const value = input[key];
      if (value) form.append(key, value);
    }
    form.append('file', input.file);
    return (await http.post<ChildDocumentView>(`/children/${id}/documents`, form)).data;
  },
  async updateDocument(
    id: string,
    documentId: string,
    input: { status?: 'ACTIVE' | 'ARCHIVED'; expiresAt?: string | null },
  ): Promise<ChildDocumentView> {
    return (await http.patch<ChildDocumentView>(`/children/${id}/documents/${documentId}`, input))
      .data;
  },
  async verifyDocument(
    id: string,
    documentId: string,
    input: { status: 'VERIFIED' | 'REJECTED'; comment?: string },
  ): Promise<ChildDocumentView> {
    return (
      await http.post<ChildDocumentView>(
        `/children/${id}/documents/${documentId}/verification`,
        input,
      )
    ).data;
  },
  async documentHistory(id: string, documentId: string): Promise<HistoryEntry[]> {
    return (await http.get<HistoryEntry[]>(`/children/${id}/documents/${documentId}/history`)).data;
  },
  async documentBlob(id: string, documentId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/children/${id}/documents/${documentId}/content`, {
        responseType: 'blob',
      })
    ).data;
  },
};

export interface ParentListQuery {
  page: number;
  pageSize: number;
  search?: string;
  phone?: string;
  branchId?: string;
  sortBy?: 'name' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

export const parentsApi = {
  async list(query: ParentListQuery): Promise<Paginated<ParentListItem>> {
    return (await http.get<Paginated<ParentListItem>>('/parents', { params: params(query) })).data;
  },
  async get(id: string): Promise<ParentDetail> {
    return (await http.get<ParentDetail>(`/parents/${id}`)).data;
  },
  async create(
    input: ParentInput & { branchId: string; confirmDuplicate?: boolean },
  ): Promise<ParentDetail> {
    return (await http.post<ParentDetail>('/parents', input)).data;
  },
  async update(id: string, input: Partial<ParentInput>): Promise<ParentDetail> {
    return (await http.patch<ParentDetail>(`/parents/${id}`, input)).data;
  },
  async children(id: string): Promise<ParentChildLink[]> {
    return (await http.get<ParentChildLink[]>(`/parents/${id}/children`)).data;
  },
  async linkChild(
    id: string,
    childId: string,
    relation: RelationInput,
  ): Promise<ParentChildLink[]> {
    return (await http.post<ParentChildLink[]>(`/parents/${id}/children`, { childId, ...relation }))
      .data;
  },
  async consents(id: string): Promise<ParentConsents> {
    return (await http.get<ParentConsents>(`/parents/${id}/consents`)).data;
  },
  async recordConsent(
    id: string,
    input: {
      consentType: ConsentType;
      action: ConsentAction;
      textVersion: string;
      source: ConsentSource;
      effectiveAt?: string;
      note?: string;
    },
  ): Promise<ParentConsents> {
    return (await http.post<ParentConsents>(`/parents/${id}/consents`, input)).data;
  },
  async history(id: string, page: number, pageSize = 20): Promise<Paginated<HistoryEntry>> {
    return (
      await http.get<Paginated<HistoryEntry>>(`/parents/${id}/history`, {
        params: { page, pageSize },
      })
    ).data;
  },
};

export const communicationsApi = {
  async preview(input: {
    childStatuses?: ChildStatus[];
    branchIds?: string[];
  }): Promise<CommunicationAudiencePreview> {
    return (
      await http.post<CommunicationAudiencePreview>('/communications/audience-preview', input)
    ).data;
  },
};

export type { BranchRef };
