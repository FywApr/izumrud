import type {
  AccountingRequestType,
  ChildClientWorkView,
  ChildMedicalSummary,
  ContactType,
  CreateTaskInput,
  DocumentPreview,
  DocumentTemplateDetail,
  DocumentTemplateType,
  DocumentTemplateView,
  GenerateDocumentInput,
  DocumentStageInput,
  GeneratedDocumentView,
  NotificationView,
  Paginated,
  ParentNotificationEventView,
  RequestField,
  RiskSettingsView,
  SuggestedAssignee,
  TaskAction,
  TaskAttachmentKind,
  TaskDetail,
  TaskKind,
  TaskListItem,
  TaskStats,
  TaskStatus,
  WorkStatusAnalytics,
  WorkStatusDefinitionView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface SuspensionView {
  id: string;
  startsOn: string;
  endsOn: string | null;
  reason: string | null;
  createdBy: { id: string; fullName: string } | null;
  createdAt: string;
  liftedAt: string | null;
  liftedBy: { id: string; fullName: string } | null;
}

export interface MedicalStatusView {
  summary: ChildMedicalSummary;
  suspensions: SuspensionView[];
  parentNotifications: ParentNotificationEventView[];
  blocking: false;
  abilities: { manage: boolean; readDetails: boolean };
}

export const medicalApi = {
  async status(childId: string) {
    return (await http.get<MedicalStatusView>(`/children/${childId}/medical`)).data;
  },
  async suspend(childId: string, body: { startsOn: string; endsOn?: string; reason: string }) {
    return (await http.post<MedicalStatusView>(`/children/${childId}/medical/suspensions`, body))
      .data;
  },
  async lift(childId: string, suspensionId: string, reason: string) {
    return (
      await http.post<MedicalStatusView>(
        `/children/${childId}/medical/suspensions/${suspensionId}/lift`,
        { reason },
      )
    ).data;
  },
};

export interface TasksQuery {
  childId?: string;
  kind?: TaskKind;
  requestType?: AccountingRequestType;
  status?: TaskStatus;
  assigneeId?: string;
  overdue?: boolean;
  mine?: boolean;
  /** У1: задачи по моим группам (закрепления учёта); отличается от `mine` (автор/исполнитель). */
  myGroups?: boolean;
  page?: number;
  pageSize?: number;
}

/** Поля multipart, в которые сервер принимает файлы (TasksService.FILE_FIELDS). */
const ATTACHMENT_FIELD: Record<TaskAttachmentKind, string> = {
  SUPPORTING_DOCUMENT: 'supportingDocument',
  RECEIPT: 'receipt',
  APPLICATION: 'application',
  DECISION: 'decision',
  OTHER: 'other',
};

export interface CreateTaskOptions {
  files?: Partial<Record<TaskAttachmentKind, File[]>>;
  /** Сохранить загруженную справку и в медицинские документы ребёнка. */
  saveToMedicalDocuments?: boolean;
  medicalDocumentType?: string;
  exemptionFrom?: string;
  exemptionTo?: string;
  issuedAt?: string;
}

export interface RequestTypeConfig {
  requestType: AccountingRequestType;
  label: string;
  fields: { field: RequestField; label: string }[];
  requiredFields: RequestField[];
}

export const tasksApi = {
  async list(query: TasksQuery) {
    return (await http.get<Paginated<TaskListItem>>('/tasks', { params: clean(query) })).data;
  },
  async stats() {
    return (await http.get<TaskStats>('/tasks/stats')).data;
  },
  async get(id: string) {
    return (await http.get<TaskDetail>(`/tasks/${id}`)).data;
  },
  async requestTypes() {
    return (await http.get<RequestTypeConfig[]>('/tasks/request-types')).data;
  },
  async assignees(branchId: string, kind: TaskKind) {
    return (
      await http.get<{ id: string; fullName: string }[]>('/tasks/assignees', {
        params: { branchId, kind },
      })
    ).data;
  },
  /** Создание запроса одним multipart-запросом: вложения уходят вместе с формой (атомарно). */
  async create(body: CreateTaskInput, options: CreateTaskOptions = {}) {
    const form = new FormData();
    for (const [key, value] of Object.entries(body)) {
      if (value === undefined || value === null || value === '') continue;
      form.append(key, String(value));
    }
    if (options.saveToMedicalDocuments) {
      form.append('saveToMedicalDocuments', 'true');
      if (options.medicalDocumentType)
        form.append('medicalDocumentType', options.medicalDocumentType);
      if (options.exemptionFrom) form.append('exemptionFrom', options.exemptionFrom);
      if (options.exemptionTo) form.append('exemptionTo', options.exemptionTo);
      if (options.issuedAt) form.append('issuedAt', options.issuedAt);
    }
    for (const [kind, files] of Object.entries(options.files ?? {})) {
      for (const file of files ?? [])
        form.append(ATTACHMENT_FIELD[kind as TaskAttachmentKind], file);
    }
    return (await http.post<TaskDetail>('/tasks', form)).data;
  },
  async suggestedAssignee(query: {
    childId: string;
    branchId: string;
    requestType?: AccountingRequestType;
    serviceId?: string;
  }) {
    return (
      await http.get<SuggestedAssignee>('/tasks/suggested-assignee', { params: clean(query) })
    ).data;
  },
  async transition(id: string, action: TaskAction, comment?: string) {
    return (
      await http.post<TaskDetail>(`/tasks/${id}/transition`, {
        action,
        ...(comment ? { comment } : {}),
      })
    ).data;
  },
  async comment(id: string, text: string) {
    return (await http.post<TaskDetail>(`/tasks/${id}/comments`, { text })).data;
  },
  async attachDocument(id: string, kind: TaskAttachmentKind, childDocumentId: string) {
    return (await http.post<TaskDetail>(`/tasks/${id}/attachments`, { kind, childDocumentId }))
      .data;
  },
  async attachFile(id: string, kind: TaskAttachmentKind, file: File) {
    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    return (await http.post<TaskDetail>(`/tasks/${id}/attachments`, form)).data;
  },
  async attachmentBlob(id: string, attachmentId: string) {
    return (
      await http.get<Blob>(`/tasks/${id}/attachments/${attachmentId}/content`, {
        responseType: 'blob',
      })
    ).data;
  },
};

export const documentsApi = {
  async templates(includeArchived = false) {
    return (
      await http.get<DocumentTemplateView[]>('/document-templates', {
        params: clean({ includeArchived }),
      })
    ).data;
  },
  async template(id: string) {
    return (await http.get<DocumentTemplateDetail>(`/document-templates/${id}`)).data;
  },
  async createTemplate(body: {
    type: DocumentTemplateType;
    name: string;
    content: string;
    signatureLabel?: string;
    comment?: string;
  }) {
    return (await http.post<DocumentTemplateDetail>('/document-templates', body)).data;
  },
  async newVersion(
    id: string,
    body: { content: string; signatureLabel?: string; comment?: string },
  ) {
    return (await http.post<DocumentTemplateDetail>(`/document-templates/${id}/versions`, body))
      .data;
  },
  async updateTemplate(
    id: string,
    body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED'; isOfficial?: boolean },
  ) {
    return (await http.patch<DocumentTemplateDetail>(`/document-templates/${id}`, body)).data;
  },
  async uploadStamp(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post<DocumentTemplateDetail>(`/document-templates/${id}/stamp`, form)).data;
  },
  async preview(body: GenerateDocumentInput) {
    return (await http.post<DocumentPreview>('/documents/preview', body)).data;
  },
  async generate(body: GenerateDocumentInput) {
    return (await http.post<GeneratedDocumentView>('/documents/generate', body)).data;
  },
  async generated(childId: string) {
    return (await http.get<GeneratedDocumentView[]>(`/children/${childId}/generated-documents`))
      .data;
  },
  /** Этап документа: «Готов к печати» / «Подписан» (отметка сотрудника, не ЭЦП). */
  async setStage(childId: string, id: string, body: DocumentStageInput) {
    return (
      await http.post<GeneratedDocumentView>(
        `/children/${childId}/generated-documents/${id}/stage`,
        body,
      )
    ).data;
  },
  async pdf(childId: string, id: string) {
    return (
      await http.get<Blob>(`/children/${childId}/generated-documents/${id}/content`, {
        params: { inline: 'true' },
        responseType: 'blob',
      })
    ).data;
  },
};

export const clientWorkApi = {
  async view(childId: string) {
    return (await http.get<ChildClientWorkView>(`/children/${childId}/client-work`)).data;
  },
  async candidates(childId: string, branchId: string) {
    return (
      await http.get<{ id: string; fullName: string }[]>(
        `/children/${childId}/responsible/candidates`,
        {
          params: { branchId },
        },
      )
    ).data;
  },
  async assign(childId: string, body: { branchId: string; userId: string; reason?: string }) {
    return (await http.post<ChildClientWorkView>(`/children/${childId}/responsible`, body)).data;
  },
  async setWorkStatus(
    childId: string,
    body: {
      statusId: string;
      reason?: string;
      comment?: string;
      branchId?: string;
      taskId?: string;
    },
  ) {
    return (await http.post<ChildClientWorkView>(`/children/${childId}/work-status`, body)).data;
  },
  async addContact(
    childId: string,
    body: {
      type: ContactType;
      contactedAt: string;
      result: string;
      comment?: string;
      nextAction?: string;
      nextActionAt?: string;
      /** Обещанная дата оплаты (ТЗ 2.2.13). */
      promisedPaymentOn?: string;
    },
  ) {
    return (await http.post<ChildClientWorkView>(`/children/${childId}/contacts`, body)).data;
  },
};

export interface WorkStatusInput {
  name: string;
  color: string;
  reasonRequired: boolean;
  commentRequired: boolean;
  countsAsRisk: boolean;
  sortOrder?: number;
}

export const workStatusesApi = {
  async list(includeInactive = false) {
    return (
      await http.get<WorkStatusDefinitionView[]>('/work-statuses', {
        params: includeInactive ? { includeInactive: 'true' } : {},
      })
    ).data;
  },
  async create(body: WorkStatusInput) {
    return (await http.post<WorkStatusDefinitionView>('/work-statuses', body)).data;
  },
  async update(id: string, body: Partial<WorkStatusInput> & { active?: boolean }) {
    return (await http.patch<WorkStatusDefinitionView>(`/work-statuses/${id}`, body)).data;
  },
  async analytics(query: { branchId?: string; notAttendingStatusId?: string }) {
    return (
      await http.get<WorkStatusAnalytics>('/work-statuses/analytics', { params: clean(query) })
    ).data;
  },
};

export type RiskSettingsInput = Pick<
  RiskSettingsView,
  | 'attendanceThresholdPercent'
  | 'attendanceWindowDays'
  | 'unpaidCheckDayOfMonth'
  | 'clearanceExpiringDays'
  | 'consecutiveAbsences'
  | 'noAttendanceDays'
  | 'paymentDueDay'
  | 'debtOverdueDay'
  | 'criticalDebtDay'
>;

export const riskSettingsApi = {
  async get(organizationId: string) {
    return (await http.get<RiskSettingsView>(`/organizations/${organizationId}/risk-settings`))
      .data;
  },
  async update(organizationId: string, body: RiskSettingsInput) {
    return (
      await http.put<RiskSettingsView>(`/organizations/${organizationId}/risk-settings`, body)
    ).data;
  },
};

export interface TaskSettingsView {
  dueBusinessDays: number;
  needsInfoReminderBusinessDays: number;
  headEscalationBusinessDays: number;
  supervisorUserId: string | null;
  accountingHeadUserId: string | null;
  voucherAccountantUserId: string | null;
  /** Окно зачёта оплаты пробного, дней после дня пробного (0–60). */
  trialOffsetWindowDays?: number;
  /** Перевод в «Холодную базу» через N дней после пробного без абонемента (1–365). */
  trialColdAfterDays?: number;
}

export interface AccountingAssignmentView {
  id: string;
  coach: { id: string; fullName: string };
  user: { id: string; fullName: string };
  validFrom: string;
  validTo: string | null;
}

export const taskSettingsApi = {
  async get(organizationId: string) {
    return (await http.get<TaskSettingsView>(`/organizations/${organizationId}/task-settings`))
      .data;
  },
  async update(organizationId: string, body: TaskSettingsView) {
    return (
      await http.put<TaskSettingsView>(`/organizations/${organizationId}/task-settings`, body)
    ).data;
  },
  async assignments(organizationId: string, history = false) {
    return (
      await http.get<AccountingAssignmentView[]>(
        `/organizations/${organizationId}/accounting-assignments`,
        { params: history ? { history: 'true' } : {} },
      )
    ).data;
  },
  async assign(organizationId: string, body: { coachId: string; userId: string }) {
    return (
      await http.put<AccountingAssignmentView[]>(
        `/organizations/${organizationId}/accounting-assignments`,
        body,
      )
    ).data;
  },
  async close(organizationId: string, id: string) {
    return (
      await http.post<AccountingAssignmentView[]>(
        `/organizations/${organizationId}/accounting-assignments/${id}/close`,
      )
    ).data;
  },
};

export const notificationsApi = {
  async list(unread = false) {
    return (
      await http.get<NotificationView[]>('/notifications', {
        params: unread ? { unread: 'true' } : {},
      })
    ).data;
  },
  async unreadCount() {
    return (await http.get<{ count: number }>('/notifications/unread-count')).data;
  },
  async read(id: string) {
    await http.post(`/notifications/${id}/read`);
  },
  async readAll() {
    await http.post('/notifications/read-all');
  },
};

/** Открыть PDF/файл во вкладке (просмотр и печать средствами браузера). */
/** Скачать файл (PDF) с именем. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
