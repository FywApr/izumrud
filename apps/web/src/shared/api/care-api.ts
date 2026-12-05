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
  TaskAction,
  TaskAttachmentKind,
  TaskDetail,
  TaskKind,
  TaskListItem,
  TaskStats,
  TaskStatus,
  WorkStatus,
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
  page?: number;
  pageSize?: number;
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
  async create(body: CreateTaskInput) {
    return (await http.post<TaskDetail>('/tasks', body)).data;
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
    body: { status: WorkStatus; taskId?: string; comment?: string },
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
