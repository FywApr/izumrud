import type {
  FulfillmentChangeView,
  FulfillmentDeliveryView,
  FulfillmentItemKind,
  FulfillmentSummaryView,
  LaunchPathView,
  LaunchSettingsUpdateRequest,
  LaunchSettingsView,
  TransferActTemplateView,
  LaunchStageAction,
  LaunchStageDetailView,
  LaunchStageFileView,
  PackageItemView,
  Paginated,
  TransferActView,
} from '@izumrud/shared';
import { http } from './http';

export interface LaunchOverviewRow {
  organizationId: string;
  organizationName: string;
  started: boolean;
  launched: boolean;
  completedStages: number;
  totalStages: number;
}

export interface StageUpdateInput {
  responsibleUserId?: string | null;
  plannedDate?: string | null;
  mandatory?: boolean;
}

export interface StageTaskInput {
  title: string;
  description?: string;
  assigneeId: string;
  dueDate: string;
}

export interface DeliveryInput {
  itemId: string;
  quantity: string;
  deliveredOn: string;
  senderName: string;
  recipientName: string;
  basis: string;
  requestKey?: string;
}

export interface PackageItemInput {
  kind: FulfillmentItemKind;
  name: string;
  unit: string;
  quantity: string;
  dueOffsetDays?: number;
  responsible?: string;
}

/** Путь запуска франчайзи и исполнение пакета (ТЗ 2.5.17). Права и область проверяет сервер. */
export const franchiseLaunchApi = {
  async overview(params: { page?: number; pageSize?: number }) {
    return (await http.get<Paginated<LaunchOverviewRow>>('/franchise/launch', { params })).data;
  },
  async path(organizationId: string) {
    return (await http.get<LaunchPathView>(`/franchise/organizations/${organizationId}/launch`))
      .data;
  },
  async start(organizationId: string) {
    return (await http.post<LaunchPathView>(`/franchise/organizations/${organizationId}/launch`))
      .data;
  },
  async stage(id: string) {
    return (await http.get<LaunchStageDetailView>(`/franchise/launch/stages/${id}`)).data;
  },
  async updateStage(id: string, body: StageUpdateInput) {
    return (await http.patch<LaunchStageDetailView>(`/franchise/launch/stages/${id}`, body)).data;
  },
  async transition(id: string, action: LaunchStageAction, comment?: string) {
    return (
      await http.post<LaunchStageDetailView>(`/franchise/launch/stages/${id}/transition`, {
        action,
        ...(comment ? { comment } : {}),
      })
    ).data;
  },
  async createTask(id: string, body: StageTaskInput) {
    return (await http.post<{ id: string }>(`/franchise/launch/stages/${id}/tasks`, body)).data;
  },
  async uploadFile(id: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return (await http.post<LaunchStageFileView>(`/franchise/launch/stages/${id}/files`, form))
      .data;
  },
  async downloadFile(id: string, fileId: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/franchise/launch/stages/${id}/files/${fileId}/download`, {
        responseType: 'blob',
      })
    ).data;
  },

  // исполнение пакета
  async packageItems(versionId: string) {
    return (await http.get<PackageItemView[]>(`/franchise/package-versions/${versionId}/items`))
      .data;
  },
  async fulfillment(organizationId: string) {
    return (
      await http.get<FulfillmentSummaryView>(
        `/franchise/organizations/${organizationId}/fulfillment`,
      )
    ).data;
  },
  async deliveries(organizationId: string, params: { page?: number; pageSize?: number }) {
    return (
      await http.get<Paginated<FulfillmentDeliveryView>>(
        `/franchise/organizations/${organizationId}/fulfillment/deliveries`,
        { params },
      )
    ).data;
  },
  async createDelivery(organizationId: string, body: DeliveryInput) {
    return (
      await http.post<FulfillmentDeliveryView>(
        `/franchise/organizations/${organizationId}/fulfillment/deliveries`,
        body,
      )
    ).data;
  },
  async confirmDelivery(id: string, body: { comment?: string; activationConfirmed?: boolean }) {
    return (
      await http.post<FulfillmentDeliveryView>(
        `/franchise/fulfillment/deliveries/${id}/confirm`,
        body,
      )
    ).data;
  },
  async voidDelivery(id: string, reason: string) {
    return (
      await http.post<FulfillmentDeliveryView>(`/franchise/fulfillment/deliveries/${id}/void`, {
        reason,
      })
    ).data;
  },
  async changes(organizationId: string) {
    return (
      await http.get<FulfillmentChangeView[]>(
        `/franchise/organizations/${organizationId}/fulfillment/changes`,
      )
    ).data;
  },
  async addChange(organizationId: string, body: { itemId: string; delta: string; reason: string }) {
    return (
      await http.post<FulfillmentChangeView[]>(
        `/franchise/organizations/${organizationId}/fulfillment/changes`,
        body,
      )
    ).data;
  },
  async acts(organizationId: string) {
    return (
      await http.get<TransferActView[]>(
        `/franchise/organizations/${organizationId}/fulfillment/acts`,
      )
    ).data;
  },
  async createAct(organizationId: string, deliveryIds: string[], requestKey?: string) {
    return (
      await http.post<TransferActView>(
        `/franchise/organizations/${organizationId}/fulfillment/acts`,
        { deliveryIds, ...(requestKey ? { requestKey } : {}) },
      )
    ).data;
  },
  async downloadAct(id: string): Promise<Blob> {
    return (
      await http.get<Blob>(`/franchise/fulfillment/acts/${id}/download`, { responseType: 'blob' })
    ).data;
  },

  async launchSettings() {
    return (await http.get<LaunchSettingsView>('/franchise/launch/settings')).data;
  },
  async updateLaunchSettings(body: LaunchSettingsUpdateRequest) {
    return (await http.put<LaunchSettingsView>('/franchise/launch/settings', body)).data;
  },
  async actTemplate() {
    return (await http.get<TransferActTemplateView>('/franchise/fulfillment/act-template')).data;
  },
  async saveActTemplate(body: { content: string; signatureLabel?: string; comment?: string }) {
    return (await http.put<TransferActTemplateView>('/franchise/fulfillment/act-template', body))
      .data;
  },
  async setActTemplateApproval(isOfficial: boolean) {
    return (
      await http.put<TransferActTemplateView>('/franchise/fulfillment/act-template/approval', {
        isOfficial,
      })
    ).data;
  },
};
