import type {
  FeatureDefinition,
  FranchiseBankDetails,
  FranchiseBranchDraft,
  FranchiseContactPerson,
  FranchiseDocumentKind,
  FranchiseLegalForm,
  FranchiseLicense,
  FranchisePackageAssignmentView,
  FranchisePackageVersionView,
  FranchisePackageView,
  FranchiseProfileDocumentsView,
  FranchiseProfileView,
  PackageReassignResultView,
  FranchiseRegistrationDocumentView,
  FranchiseRegistrationStatus,
  FranchiseRegistrationView,
  FranchiseResponsibleCandidateView,
  FranchiseStatus,
  FranchiseStatusHistoryView,
  FeatureCode,
  Paginated,
  RoyaltyModel,
} from '@izumrud/shared';
import { http } from './http';
import type { PackageItemInput } from './franchise-launch-api';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Подмножество шагов заявки (передаются только изменяемые разделы). */
export interface RegistrationUpdateInput {
  company?: {
    legalForm?: FranchiseLegalForm;
    legalName?: string;
    bin?: string;
    city?: string;
    address?: string;
    phone?: string;
  };
  head?: FranchiseContactPerson;
  contacts?: FranchiseContactPerson[];
  branches?: FranchiseBranchDraft[];
  bank?: FranchiseBankDetails;
  licenses?: FranchiseLicense[];
  contract?: { number?: string | null; date?: string | null };
  packageVersionId?: string;
}

export interface ProfileUpdateInput {
  legalForm?: FranchiseLegalForm;
  legalName?: string;
  bin?: string;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  workingHours?: string | null;
  responsibleAdminUserId?: string | null;
  contractNumber?: string | null;
  contractDate?: string | null;
  territory?: string | null;
  exclusiveZone?: boolean;
  bank?: FranchiseBankDetails | null;
  licenses?: FranchiseLicense[];
  head?: FranchiseContactPerson | null;
  contacts?: FranchiseContactPerson[];
}

export interface VersionCreateInput {
  features: FeatureCode[];
  royaltyModel: RoyaltyModel;
  fixedAmount?: string;
  percent?: string;
  royaltyStartDate?: string;
  paymentTermDays?: number;
  comment?: string;
  /** Положенные позиции пакета (ТЗ 2.5.17); версия неизменяема. */
  items?: PackageItemInput[];
}

export interface OrganizationPackageView {
  current: FranchisePackageAssignmentView | null;
  history: FranchisePackageAssignmentView[];
}

interface ListQuery {
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

/** API ядра франчайзинга (ТЗ 2.5.9, 2.5.13). Права и область проверяет сервер. */
export const franchiseApi = {
  // заявки
  async listApplications(query: ListQuery & { status?: FranchiseRegistrationStatus }) {
    return (
      await http.get<Paginated<FranchiseRegistrationView>>('/franchise/applications', {
        params: clean(query),
      })
    ).data;
  },
  async getApplication(id: string) {
    return (await http.get<FranchiseRegistrationView>(`/franchise/applications/${id}`)).data;
  },
  async createApplication(body: RegistrationUpdateInput) {
    return (await http.post<FranchiseRegistrationView>('/franchise/applications', body)).data;
  },
  async updateApplication(id: string, body: RegistrationUpdateInput) {
    return (await http.patch<FranchiseRegistrationView>(`/franchise/applications/${id}`, body))
      .data;
  },
  async submit(id: string) {
    return (await http.post<FranchiseRegistrationView>(`/franchise/applications/${id}/submit`))
      .data;
  },
  async startReview(id: string) {
    return (
      await http.post<FranchiseRegistrationView>(`/franchise/applications/${id}/start-review`)
    ).data;
  },
  async approve(id: string, body: { documentsChecked: boolean; comment?: string }) {
    return (
      await http.post<FranchiseRegistrationView>(`/franchise/applications/${id}/approve`, body)
    ).data;
  },
  async reject(id: string, body: { reason: string }) {
    return (
      await http.post<FranchiseRegistrationView>(`/franchise/applications/${id}/reject`, body)
    ).data;
  },
  async listDocuments(id: string) {
    return (
      await http.get<FranchiseRegistrationDocumentView[]>(`/franchise/applications/${id}/documents`)
    ).data;
  },
  async uploadDocument(id: string, kind: FranchiseDocumentKind, file: File) {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    return (
      await http.post<FranchiseRegistrationDocumentView>(
        `/franchise/applications/${id}/documents`,
        form,
      )
    ).data;
  },
  async removeDocument(id: string, documentId: string) {
    await http.delete(`/franchise/applications/${id}/documents/${documentId}`);
  },
  /** Документ скачивается через API с авторизацией (публичных ссылок нет). */
  async downloadDocument(id: string, documentId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/franchise/applications/${id}/documents/${documentId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },

  // организации
  async listOrganizations(query: ListQuery & { status?: FranchiseStatus }) {
    return (
      await http.get<Paginated<FranchiseProfileView>>('/franchise/organizations', {
        params: clean(query),
      })
    ).data;
  },
  async getOrganization(id: string) {
    return (await http.get<FranchiseProfileView>(`/franchise/organizations/${id}`)).data;
  },
  async updateOrganization(id: string, body: ProfileUpdateInput) {
    return (await http.patch<FranchiseProfileView>(`/franchise/organizations/${id}`, body)).data;
  },
  async changeStatus(id: string, body: { status: FranchiseStatus; reason: string }) {
    return (await http.post<FranchiseProfileView>(`/franchise/organizations/${id}/status`, body))
      .data;
  },
  async statusHistory(id: string) {
    return (
      await http.get<FranchiseStatusHistoryView[]>(`/franchise/organizations/${id}/status-history`)
    ).data;
  },
  async organizationPackage(id: string) {
    return (await http.get<OrganizationPackageView>(`/franchise/organizations/${id}/package`)).data;
  },
  async assignPackage(id: string, body: { packageVersionId: string; reason?: string }) {
    return (
      await http.put<FranchisePackageAssignmentView>(`/franchise/organizations/${id}/package`, body)
    ).data;
  },

  /** Логотип (приватный файл) — через API с авторизацией. */
  async listOrganizationDocuments(id: string) {
    return (
      await http.get<FranchiseProfileDocumentsView>(`/franchise/organizations/${id}/documents`)
    ).data;
  },
  async uploadOrganizationDocument(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post(`/franchise/organizations/${id}/documents`, form)).data;
  },
  async removeOrganizationDocument(id: string, fileId: string) {
    await http.delete(`/franchise/organizations/${id}/documents/${fileId}`);
  },
  async downloadOrganizationDocument(id: string, fileId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/franchise/organizations/${id}/documents/${fileId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },
  async downloadApplicationDocument(id: string, documentId: string): Promise<Blob> {
    return (
      await http.get<Blob>(
        `/franchise/organizations/${id}/application-documents/${documentId}/download`,
        { responseType: 'blob' },
      )
    ).data;
  },
  async reassignVersions(
    packageId: string,
    body: {
      fromVersionId: string;
      toVersionId: string;
      organizationIds?: string[];
      reason?: string;
    },
  ) {
    return (
      await http.post<PackageReassignResultView>(
        `/franchise/packages/${packageId}/reassign-versions`,
        body,
      )
    ).data;
  },
  async uploadLogo(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post<FranchiseProfileView>(`/franchise/organizations/${id}/logo`, form))
      .data;
  },
  async downloadLogo(id: string): Promise<Blob> {
    return (await http.get<Blob>(`/franchise/organizations/${id}/logo`, { responseType: 'blob' }))
      .data;
  },
  async responsibleCandidates(id: string) {
    return (
      await http.get<FranchiseResponsibleCandidateView[]>(
        `/franchise/organizations/${id}/responsible-candidates`,
      )
    ).data;
  },

  // пакеты
  async featureCatalog() {
    return (await http.get<FeatureDefinition[]>('/franchise/feature-catalog')).data;
  },
  async listPackages() {
    return (await http.get<FranchisePackageView[]>('/franchise/packages')).data;
  },
  async createPackage(body: { code: string; name: string; description?: string }) {
    return (await http.post<FranchisePackageView>('/franchise/packages', body)).data;
  },
  async updatePackage(
    id: string,
    body: { name?: string; description?: string | null; status?: 'ACTIVE' | 'ARCHIVED' },
  ) {
    return (await http.patch<FranchisePackageView>(`/franchise/packages/${id}`, body)).data;
  },
  async versions(id: string) {
    return (await http.get<FranchisePackageVersionView[]>(`/franchise/packages/${id}/versions`))
      .data;
  },
  async createVersion(id: string, body: VersionCreateInput) {
    return (
      await http.post<FranchisePackageVersionView>(`/franchise/packages/${id}/versions`, body)
    ).data;
  },
};
