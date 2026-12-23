import type {
  AuditAssignmentStatus,
  AuditAssignmentView,
  AuditCorrectionInput,
  AuditFactsView,
  AuditMethodologyCreateRequest,
  AuditMethodologyView,
  AuditRatingView,
  ChecklistAnswerType,
  ChecklistAssignmentTarget,
  ChecklistEmployeeCandidateView,
  ChecklistFileKind,
  ChecklistPurpose,
  ChecklistRunStatus,
  ChecklistSectionInput,
  ChecklistVerdict,
  ChecklistVersionView,
  FindingSeverity,
  FindingStatus,
  Paginated,
  SignatureKind,
  StandardVersionView,
  StandardView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Контракт ответов модуля «Чек-листы, стандарты и аудиты» (ТЗ 2.5.8, 2.5.11, 2.5.12; ADR-070). */

export interface StandardRef {
  id: string;
  code: string;
  title: string;
}

export interface TemplateListItem {
  id: string;
  organizationId: string | null;
  purpose: ChecklistPurpose;
  title: string;
  standard: StandardRef | null;
  archived: boolean;
  publishedVersion: number | null;
  hasDraft: boolean;
  activeAssignments: number;
  canManage: boolean;
}

export interface TemplateVersionRef {
  id: string;
  version: number;
  status: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
}

export interface TemplateDetail {
  id: string;
  organizationId: string | null;
  purpose: ChecklistPurpose;
  standard: StandardRef | null;
  archived: boolean;
  canManage: boolean;
  versions: TemplateVersionRef[];
  published: ChecklistVersionView | null;
  draft: ChecklistVersionView | null;
}

export interface TemplateListQuery {
  purpose?: ChecklistPurpose;
  archived?: boolean;
  organizationId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface TemplateCreateInput {
  organizationId?: string | null;
  title: string;
  description?: string;
  purpose: ChecklistPurpose;
  standardId?: string;
  sections: ChecklistSectionInput[];
}

export interface DraftInput {
  title: string;
  description?: string | null;
  sections: ChecklistSectionInput[];
}

export interface AssignmentView {
  id: string;
  targetType: ChecklistAssignmentTarget;
  organizationId: string;
  branchId: string | null;
  branchName: string | null;
  role: { code: string; name: string } | null;
  user: { id: string; fullName: string } | null;
  createdAt: string;
}

export interface AssignmentInput {
  targetType: ChecklistAssignmentTarget;
  organizationId: string;
  branchId?: string;
  roleId?: string;
  userId?: string;
}

export interface RunListItem {
  id: string;
  purpose: ChecklistPurpose;
  status: ChecklistRunStatus;
  organizationId: string;
  branch: { id: string; name: string };
  executor: { id: string; fullName: string };
  templateId: string;
  title: string;
  version: number;
  performedOn: string;
  startedAt: string;
  completedAt: string | null;
  findingsTotal: number;
  openCriticalFindings: number;
}

export interface RunListQuery {
  organizationId?: string;
  branchId?: string;
  templateId?: string;
  executorId?: string;
  status?: ChecklistRunStatus;
  dateFrom?: string;
  dateTo?: string;
  hasOpenCritical?: boolean;
  page?: number;
  pageSize?: number;
}

export interface RunStartInput {
  templateId: string;
  branchId: string;
  performedOn?: string;
}

export interface RunSignatureView {
  kind: SignatureKind;
  signedBy: { id: string; fullName: string } | null;
  signedAt: string | null;
  isLegallySignificantESignature: false;
  notice: string;
}

export interface RunAnswerView {
  valueBool: boolean | null;
  valueText: string | null;
  valueDate: string | null;
  valueOption: string | null;
  comment: string | null;
  verdict: ChecklistVerdict | null;
  answeredBy: { id: string; fullName: string } | null;
  answeredAt: string;
  signature: RunSignatureView | null;
}

export interface RunItemView {
  id: string;
  title: string;
  description: string | null;
  answerType: ChecklistAnswerType;
  required: boolean;
  options: string[];
  answer: RunAnswerView | null;
}

export interface RunSectionView {
  id: string;
  title: string;
  items: RunItemView[];
}

export interface RunFileView {
  id: string;
  kind: ChecklistFileKind;
  itemId: string | null;
  findingId: string | null;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface TaskRef {
  id: string;
  number: string;
  status: string;
}

export interface RunFindingView {
  id: string;
  itemId: string | null;
  severity: FindingSeverity;
  severityLabel: string;
  description: string;
  status: FindingStatus;
  resolvedAt: string | null;
  resolutionComment: string | null;
  task: TaskRef | null;
  createdAt: string;
}

export interface RunEventView {
  id: string;
  kind: string;
  actor: { id: string; fullName: string } | null;
  data: unknown;
  createdAt: string;
}

export interface RunDetail {
  id: string;
  purpose: ChecklistPurpose;
  status: ChecklistRunStatus;
  organizationId: string;
  branch: { id: string; name: string };
  executor: { id: string; fullName: string };
  performedOn: string;
  startedAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  template: {
    id: string;
    title: string;
    version: number;
    standard: StandardRef | null;
    standardVersion: number | null;
  };
  canEdit: boolean;
  canCancel: boolean;
  signatureNotice: string;
  sections: RunSectionView[];
  files: RunFileView[];
  findings: RunFindingView[];
  events: RunEventView[];
  facts: AuditFactsView;
}

/** Значение ответа на пункт: сервер заменяет его целиком (PUT), поэтому отправляются все поля. */
export interface AnswerInput {
  valueBool: boolean | null;
  valueText: string | null;
  valueDate: string | null;
  valueOption: string | null;
  comment: string | null;
  verdict: ChecklistVerdict | null;
  signature: 'ACKNOWLEDGEMENT' | null;
}

export interface FileUploadInput {
  file: File;
  kind: ChecklistFileKind;
  itemId?: string;
  findingId?: string;
}

export interface FindingInput {
  itemId?: string;
  severity: FindingSeverity;
  description: string;
}

export interface FindingRow {
  id: string;
  auditId: string;
  organizationId: string;
  organizationName: string;
  branchId: string;
  branchName: string;
  severity: FindingSeverity;
  severityLabel: string;
  status: FindingStatus;
  description: string;
  auditDate: string;
  task: TaskRef | null;
  createdAt: string;
}

export interface FindingListQuery {
  organizationId?: string;
  branchId?: string;
  severity?: FindingSeverity;
  status?: FindingStatus;
  page?: number;
  pageSize?: number;
}

export interface AuditSeverityCounts {
  MINOR: number;
  MAJOR: number;
  CRITICAL: number;
}

export interface AuditSummaryTotals {
  auditsCompleted: number;
  auditsInProgress: number;
  auditsCancelled: number;
  findingsTotal: number;
  findingsBySeverity: AuditSeverityCounts;
  openFindings: number;
  openCriticalFindings: number;
}

export interface AuditSummaryOrganization extends AuditSummaryTotals {
  organizationId: string;
  organizationName: string;
  lastAuditOn: string | null;
  branchesAudited: number;
}

export interface AuditSummaryBranch extends AuditSummaryTotals {
  organizationId: string;
  branchId: string;
  branchName: string;
  lastAuditOn: string | null;
  lastAudit?: {
    itemsTotal: number;
    itemsPassed: number;
    itemsFailed: number;
    findingsTotal: number;
    rating: AuditRatingView;
  } | null;
}

export interface AuditAssignmentListQuery {
  organizationId?: string;
  branchId?: string;
  auditorUserId?: string;
  status?: AuditAssignmentStatus;
  overdue?: boolean;
  page?: number;
  pageSize?: number;
}

export interface AuditAssignmentInput {
  templateId: string;
  organizationId: string;
  branchId?: string;
  dueOn: string;
  auditorUserId?: string;
}

export type AuditAssignmentPage = Paginated<AuditAssignmentView> & { overdueTotal: number };

export interface AuditSummaryView {
  totals: AuditSummaryTotals;
  byOrganization: AuditSummaryOrganization[];
  byBranch: AuditSummaryBranch[];
  rating: AuditRatingView;
  methodology?: { status: 'PENDING' | 'APPROVED'; version: number | null } | null;
}

export interface StandardDetail extends StandardView {
  versions: StandardVersionView[];
}

export interface StandardCreateInput {
  code: string;
  title: string;
  description?: string;
  body: string;
  effectiveFrom?: string;
}

export interface StandardVersionInput {
  body: string;
  changeNote?: string;
  effectiveFrom?: string;
}

export type RunKind = 'GENERAL' | 'AUDIT';

/** Базовый путь API прохождений: чек-листы — /checklists/runs, аудиты — /audits. */
export function runBase(kind: RunKind): string {
  return kind === 'AUDIT' ? '/audits' : '/checklists/runs';
}

/** API модуля «Чек-листы, стандарты и аудиты». Права и область данных проверяет сервер. */
export const checklistsApi = {
  // ---- шаблоны
  async listTemplates(query: TemplateListQuery) {
    return (
      await http.get<Paginated<TemplateListItem>>('/checklists/templates', {
        params: clean(query),
      })
    ).data;
  },
  async getTemplate(id: string) {
    return (await http.get<TemplateDetail>(`/checklists/templates/${id}`)).data;
  },
  async getVersion(id: string, version: number) {
    return (await http.get<ChecklistVersionView>(`/checklists/templates/${id}/versions/${version}`))
      .data;
  },
  async createTemplate(body: TemplateCreateInput) {
    return (await http.post<TemplateDetail>('/checklists/templates', body)).data;
  },
  async saveDraft(id: string, body: DraftInput) {
    return (await http.put<TemplateDetail>(`/checklists/templates/${id}/draft`, body)).data;
  },
  async discardDraft(id: string) {
    return (await http.delete<TemplateDetail>(`/checklists/templates/${id}/draft`)).data;
  },
  async publish(id: string) {
    return (await http.post<TemplateDetail>(`/checklists/templates/${id}/publish`)).data;
  },
  async setArchived(id: string, archived: boolean) {
    return (
      await http.post<TemplateDetail>(
        `/checklists/templates/${id}/${archived ? 'archive' : 'restore'}`,
      )
    ).data;
  },
  async employeeCandidates(query: { organizationId: string; branchId?: string; q?: string }) {
    return (
      await http.get<ChecklistEmployeeCandidateView[]>('/checklists/employee-candidates', {
        params: clean(query),
      })
    ).data;
  },
  async listAssignments(id: string) {
    return (await http.get<AssignmentView[]>(`/checklists/templates/${id}/assignments`)).data;
  },
  async createAssignment(id: string, body: AssignmentInput) {
    return (await http.post<{ id: string }>(`/checklists/templates/${id}/assignments`, body)).data;
  },
  async revokeAssignment(id: string, assignmentId: string) {
    await http.delete(`/checklists/templates/${id}/assignments/${assignmentId}`);
  },

  // ---- прохождения и аудиты
  async listRuns(kind: RunKind, query: RunListQuery) {
    const url = kind === 'AUDIT' ? '/audits' : '/checklists/runs';
    return (await http.get<Paginated<RunListItem>>(url, { params: clean(query) })).data;
  },
  async getRun(kind: RunKind, id: string) {
    return (await http.get<RunDetail>(`${runBase(kind)}/${id}`)).data;
  },
  async startRun(kind: RunKind, body: RunStartInput) {
    return (await http.post<RunDetail>(runBase(kind), clean(body))).data;
  },
  async setAnswer(kind: RunKind, id: string, itemId: string, body: AnswerInput) {
    return (await http.put<RunDetail>(`${runBase(kind)}/${id}/answers/${itemId}`, body)).data;
  },
  async complete(kind: RunKind, id: string, corrections?: AuditCorrectionInput[]) {
    const body = kind === 'AUDIT' && corrections?.length ? { corrections } : undefined;
    return (await http.post<RunDetail>(`${runBase(kind)}/${id}/complete`, body)).data;
  },
  async cancel(kind: RunKind, id: string, reason: string) {
    return (await http.post<RunDetail>(`${runBase(kind)}/${id}/cancel`, { reason })).data;
  },
  async uploadFile(kind: RunKind, id: string, input: FileUploadInput) {
    const form = new FormData();
    form.append('kind', input.kind);
    if (input.itemId) form.append('itemId', input.itemId);
    if (input.findingId) form.append('findingId', input.findingId);
    form.append('file', input.file);
    return (await http.post<RunFileView>(`${runBase(kind)}/${id}/files`, form)).data;
  },
  async removeFile(kind: RunKind, id: string, fileId: string) {
    await http.delete(`${runBase(kind)}/${id}/files/${fileId}`);
  },
  async downloadFile(kind: RunKind, id: string, fileId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`${runBase(kind)}/${id}/files/${fileId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },
  async checklistsSummary(query: { organizationId?: string }) {
    return (
      await http.get<{
        totals: { started: number; completed: number; inProgress: number; cancelled: number };
      }>('/checklists/summary', { params: clean(query) })
    ).data;
  },

  // ---- аудиты: замечания и сводка
  async createFinding(auditId: string, body: FindingInput) {
    return (await http.post<{ id: string }>(`/audits/${auditId}/findings`, clean(body))).data;
  },
  async updateFinding(
    auditId: string,
    findingId: string,
    body: { severity?: FindingSeverity; description?: string },
  ) {
    await http.patch(`/audits/${auditId}/findings/${findingId}`, body);
  },
  async removeFinding(auditId: string, findingId: string) {
    await http.delete(`/audits/${auditId}/findings/${findingId}`);
  },
  async listFindings(query: FindingListQuery) {
    return (await http.get<Paginated<FindingRow>>('/audits/findings', { params: clean(query) }))
      .data;
  },
  async setFindingStatus(findingId: string, status: FindingStatus, comment?: string) {
    return (
      await http.patch<{ id: string; status: FindingStatus }>(
        `/audits/findings/${findingId}/status`,
        clean({ status, comment }),
      )
    ).data;
  },
  async auditSummary(query: { organizationId?: string; branchId?: string }) {
    return (await http.get<AuditSummaryView>('/audits/summary', { params: clean(query) })).data;
  },

  // ---- назначения проверок и методика рейтинга
  async listAuditAssignments(query: AuditAssignmentListQuery) {
    return (await http.get<AuditAssignmentPage>('/audits/assignments', { params: clean(query) }))
      .data;
  },
  async createAuditAssignment(body: AuditAssignmentInput) {
    return (await http.post<AuditAssignmentView>('/audits/assignments', clean(body))).data;
  },
  async revokeAuditAssignment(id: string) {
    await http.delete(`/audits/assignments/${id}`);
  },
  async listMethodologies() {
    return (await http.get<AuditMethodologyView[]>('/audits/rating-methodologies')).data;
  },
  async createMethodology(body: AuditMethodologyCreateRequest) {
    return (await http.post<AuditMethodologyView>('/audits/rating-methodologies', body)).data;
  },
  async approveMethodology(id: string) {
    return (await http.post<AuditMethodologyView>(`/audits/rating-methodologies/${id}/approve`))
      .data;
  },

  // ---- стандарты
  async listStandards(query: { archived?: boolean; q?: string; page?: number; pageSize?: number }) {
    return (await http.get<Paginated<StandardView>>('/standards', { params: clean(query) })).data;
  },
  async getStandard(id: string) {
    return (await http.get<StandardDetail>(`/standards/${id}`)).data;
  },
  async createStandard(body: StandardCreateInput) {
    return (await http.post<StandardDetail>('/standards', body)).data;
  },
  async addStandardVersion(id: string, body: StandardVersionInput) {
    return (await http.post<StandardDetail>(`/standards/${id}/versions`, body)).data;
  },
  async setStandardArchived(id: string, archived: boolean) {
    return (await http.post<StandardDetail>(`/standards/${id}/${archived ? 'archive' : 'restore'}`))
      .data;
  },
};
