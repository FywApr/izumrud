import type {
  AreaChangeInput,
  BranchCapacityView,
  BranchDetail,
  BranchInput,
  BranchListQuery,
  BranchListResponse,
  BranchProfileData,
  BranchProfileView,
  EquipmentCategoryView,
  EquipmentCondition,
  EquipmentInput,
  EquipmentItemView,
  EquipmentKind,
  EquipmentListResponse,
  EquipmentMoveInput,
  EquipmentMovementView,
  HallInput,
  OrganizationOption,
  ProfileHistoryView,
  WeeklySchedule,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface HistoryEntry {
  id: string;
  action: string;
  diff: unknown;
  createdAt: string;
  actor: { id: string; fullName: string } | null;
}

export interface EquipmentQuery {
  search?: string;
  categoryId?: string;
  hallId?: string;
  condition?: EquipmentCondition;
  kind?: EquipmentKind;
  status?: 'ACTIVE' | 'ARCHIVED';
  includeEmpty?: boolean;
  page?: number;
  pageSize?: number;
}

/** API модуля «Филиалы» (ТЗ 2.1.14–2.1.17). Права и область проверяет сервер. */
export const branchesApi = {
  async list(query: BranchListQuery) {
    return (await http.get<BranchListResponse>('/branches', { params: clean(query) })).data;
  },
  async get(id: string, period: { from?: string; to?: string } = {}) {
    return (await http.get<BranchDetail>(`/branches/${id}`, { params: clean(period) })).data;
  },
  async organizations(type?: 'OWN' | 'FRANCHISE') {
    return (
      await http.get<OrganizationOption[]>('/branches/organizations', { params: clean({ type }) })
    ).data;
  },
  async administratorCandidates(organizationId: string, branchId?: string) {
    return (
      await http.get<{ id: string; fullName: string }[]>('/branches/administrator-candidates', {
        params: clean({ organizationId, branchId }),
      })
    ).data;
  },
  async create(body: BranchInput) {
    return (await http.post<BranchDetail>('/branches', body)).data;
  },
  async update(id: string, body: Partial<Omit<BranchInput, 'organizationId' | 'type'>>) {
    return (await http.patch<BranchDetail>(`/branches/${id}`, body)).data;
  },
  async setStatus(id: string, body: { status: 'ACTIVE' | 'ARCHIVED'; reason: string }) {
    return (await http.post<BranchDetail>(`/branches/${id}/status`, body)).data;
  },
  async history(id: string) {
    return (await http.get<HistoryEntry[]>(`/branches/${id}/history`)).data;
  },
  async capacity(id: string, period: { from?: string; to?: string }) {
    return (
      await http.get<BranchCapacityView>(`/branches/${id}/capacity`, { params: clean(period) })
    ).data;
  },
  // Характеристика
  async profile(id: string) {
    return (await http.get<BranchProfileView>(`/branches/${id}/profile`)).data;
  },
  async saveProfile(
    id: string,
    body: {
      currentStep?: number;
      data?: BranchProfileData;
      totalAreaSqm?: string | null;
      reason?: string;
    },
  ) {
    return (await http.put<BranchProfileView>(`/branches/${id}/profile`, body)).data;
  },
  async completeProfile(id: string) {
    return (await http.post<BranchProfileView>(`/branches/${id}/profile/complete`)).data;
  },
  async changeArea(id: string, body: AreaChangeInput) {
    return (await http.post<BranchProfileView>(`/branches/${id}/profile/area`, body)).data;
  },
  async profileHistory(id: string) {
    return (await http.get<ProfileHistoryView>(`/branches/${id}/profile/history`)).data;
  },
  async addHall(id: string, body: HallInput) {
    return (await http.post<BranchProfileView>(`/branches/${id}/profile/halls`, body)).data;
  },
  async updateHall(
    id: string,
    hallId: string,
    body: {
      name?: string;
      purpose?: string | null;
      comment?: string | null;
      availability?: WeeklySchedule | null;
      area?: AreaChangeInput;
      endUsage?: { usedTo: string; reason: string };
    },
  ) {
    return (await http.patch<BranchProfileView>(`/branches/${id}/profile/halls/${hallId}`, body))
      .data;
  },
  async uploadPhoto(id: string, section: number, file: File, caption?: string) {
    const form = new FormData();
    form.append('section', String(section));
    if (caption) form.append('caption', caption);
    form.append('file', file);
    return (await http.post<BranchProfileView>(`/branches/${id}/profile/photos`, form)).data;
  },
  async photo(id: string, photoId: string) {
    return (
      await http.get<Blob>(`/branches/${id}/profile/photos/${photoId}/content`, {
        responseType: 'blob',
      })
    ).data;
  },
  async archivePhoto(id: string, photoId: string) {
    return (await http.post<BranchProfileView>(`/branches/${id}/profile/photos/${photoId}/archive`))
      .data;
  },
};

export const equipmentApi = {
  async categories(includeArchived = false) {
    return (
      await http.get<EquipmentCategoryView[]>('/equipment-categories', {
        params: clean({ includeArchived }),
      })
    ).data;
  },
  async createCategory(body: { name: string; sortOrder?: number }) {
    return (await http.post<EquipmentCategoryView>('/equipment-categories', body)).data;
  },
  async list(branchId: string, query: EquipmentQuery) {
    return (
      await http.get<EquipmentListResponse>(`/branches/${branchId}/equipment`, {
        params: clean(query),
      })
    ).data;
  },
  async create(branchId: string, body: EquipmentInput) {
    return (await http.post<EquipmentItemView>(`/branches/${branchId}/equipment`, body)).data;
  },
  async update(
    id: string,
    body: Partial<EquipmentInput> & { status?: 'ACTIVE' | 'ARCHIVED'; reason?: string },
  ) {
    return (await http.patch<EquipmentItemView>(`/equipment/${id}`, body)).data;
  },
  async move(id: string, body: EquipmentMoveInput) {
    return (await http.post<EquipmentMovementView>(`/equipment/${id}/move`, body)).data;
  },
  async history(id: string) {
    return (
      await http.get<{
        item: EquipmentItemView;
        movements: EquipmentMovementView[];
        events: HistoryEntry[];
      }>(`/equipment/${id}/history`)
    ).data;
  },
  async movements(branchId: string) {
    return (await http.get<EquipmentMovementView[]>(`/branches/${branchId}/equipment/movements`))
      .data;
  },
};
