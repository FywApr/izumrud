import type {
  ChangeConditionsInput,
  ChildServicesView,
  CoachCategoryView,
  CoachView,
  CalendarMismatchItem,
  CreateEnrollmentInput,
  CreateEnrollmentResult,
  DirectionView,
  EnrollmentOptions,
  ExpelResult,
  ExpulsionView,
  GroupView,
  HallView,
  PriceScope,
  QuoteRequest,
  QuoteResult,
  ScheduleSlotView,
  ServiceDetail,
  TariffCategory,
  TariffDetail,
  TariffListItem,
  TariffTab,
  TrainingLevel,
  TransferInput,
  TransferPreview,
  TransferPreviewInput,
  ServiceRegistryPage,
  ServiceTransferRegistryPage,
  ServicePaymentType,
  ServiceStatus,
  VoucherSurchargeOptionView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface PriceVersionInput {
  amount: string;
  surchargeAmount?: string;
  effectiveFrom: string;
  scope: PriceScope;
  city?: string;
  branchIds?: string[];
  coachCategoryId?: string;
  comment?: string;
}

export interface TariffFieldsInput {
  directionId?: string | null;
  level?: TrainingLevel | null;
  lessonsPerWeek?: number | null;
  lessonsPerMonth?: number | null;
  lessonDurationMinutes?: number | null;
  validityDays?: number | null;
  territory?: PriceScope;
  territoryCity?: string;
  territoryBranchIds?: string[];
}

export interface CreateTariffInput extends TariffFieldsInput {
  name: string;
  category: TariffCategory;
  priceByCoachCategory?: boolean;
  price: PriceVersionInput;
}

export interface SlotInput {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface CreateGroupInput {
  branchId: string;
  name: string;
  directionId: string;
  level: TrainingLevel;
  additionalLevels?: TrainingLevel[];
  coachId: string;
  hallId: string;
  capacity?: number;
  isCompetitive?: boolean;
  slots: SlotInput[];
}

export interface ServiceHistoryEntry {
  id: string;
  action: string;
  diff: unknown;
  createdAt: string;
  actor: { id: string; fullName: string } | null;
}

export const tariffsApi = {
  async list(query: {
    tab?: TariffTab;
    category?: TariffCategory;
    search?: string;
    includeArchived?: boolean;
  }) {
    return (await http.get<TariffListItem[]>('/tariffs', { params: clean(query) })).data;
  },
  async get(id: string) {
    return (await http.get<TariffDetail>(`/tariffs/${id}`)).data;
  },
  async cities() {
    return (await http.get<string[]>('/tariffs/cities')).data;
  },
  async create(body: CreateTariffInput) {
    return (await http.post<TariffDetail>('/tariffs', body)).data;
  },
  async update(
    id: string,
    body: TariffFieldsInput & { name?: string; status?: 'ACTIVE' | 'ARCHIVED' },
  ) {
    return (await http.patch<TariffDetail>(`/tariffs/${id}`, body)).data;
  },
  async addPriceVersion(id: string, body: PriceVersionInput) {
    return (await http.post<TariffDetail>(`/tariffs/${id}/price-versions`, body)).data;
  },
  async surchargeOptions(includeArchived = false) {
    return (
      await http.get<VoucherSurchargeOptionView[]>('/voucher-surcharge-options', {
        params: clean({ includeArchived }),
      })
    ).data;
  },
  async createSurchargeOption(body: { name: string; amount: string }) {
    return (await http.post<VoucherSurchargeOptionView>('/voucher-surcharge-options', body)).data;
  },
  async updateSurchargeOption(id: string, body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) {
    return (await http.patch<VoucherSurchargeOptionView>(`/voucher-surcharge-options/${id}`, body))
      .data;
  },
  async coachCategories(includeArchived = false) {
    return (
      await http.get<CoachCategoryView[]>('/coach-categories', {
        params: clean({ includeArchived }),
      })
    ).data;
  },
  async createCoachCategory(body: { name: string; sortOrder?: number }) {
    return (await http.post<CoachCategoryView>('/coach-categories', body)).data;
  },
  async updateCoachCategory(
    id: string,
    body: { name?: string; sortOrder?: number; status?: 'ACTIVE' | 'ARCHIVED' },
  ) {
    return (await http.patch<CoachCategoryView>(`/coach-categories/${id}`, body)).data;
  },
};

export const catalogApi = {
  async directions(includeArchived = false) {
    return (await http.get<DirectionView[]>('/directions', { params: clean({ includeArchived }) }))
      .data;
  },
  async createDirection(name: string) {
    return (await http.post<DirectionView>('/directions', { name })).data;
  },
  async updateDirection(id: string, body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) {
    return (await http.patch<DirectionView>(`/directions/${id}`, body)).data;
  },
  async coaches(query: { branchId?: string; includeArchived?: boolean } = {}) {
    return (await http.get<CoachView[]>('/coaches', { params: clean(query) })).data;
  },
  async createCoach(body: {
    fullName: string;
    phone?: string;
    branchIds: string[];
    categoryId?: string | null;
  }) {
    return (await http.post<CoachView>('/coaches', body)).data;
  },
  async updateCoach(
    id: string,
    body: {
      fullName?: string;
      phone?: string;
      branchIds?: string[];
      categoryId?: string | null;
      /** Учётная запись тренера: права «*.own» (свои группы и занятия). */
      userId?: string | null;
      status?: 'ACTIVE' | 'ARCHIVED';
    },
  ) {
    return (await http.patch<CoachView>(`/coaches/${id}`, body)).data;
  },
  async halls(query: { branchId?: string; includeArchived?: boolean } = {}) {
    return (await http.get<HallView[]>('/halls', { params: clean(query) })).data;
  },
  async createHall(body: { branchId: string; name: string }) {
    return (await http.post<HallView>('/halls', body)).data;
  },
  async updateHall(id: string, body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) {
    return (await http.patch<HallView>(`/halls/${id}`, body)).data;
  },
  async groups(query: { branchId?: string; coachId?: string; includeArchived?: boolean } = {}) {
    return (await http.get<GroupView[]>('/groups', { params: clean(query) })).data;
  },
  async createGroup(body: CreateGroupInput) {
    return (await http.post<GroupView>('/groups', body)).data;
  },
  async updateGroup(
    id: string,
    body: Partial<
      Pick<
        CreateGroupInput,
        'name' | 'level' | 'additionalLevels' | 'coachId' | 'hallId' | 'capacity' | 'isCompetitive'
      >
    > & {
      status?: 'ACTIVE' | 'ARCHIVED';
    },
  ) {
    return (await http.patch<GroupView>(`/groups/${id}`, body)).data;
  },
  async addSlot(groupId: string, body: SlotInput) {
    return (await http.post<ScheduleSlotView>(`/groups/${groupId}/slots`, body)).data;
  },
  async archiveSlot(groupId: string, slotId: string) {
    await http.post(`/groups/${groupId}/slots/${slotId}/archive`);
  },
};

export const enrollmentsApi = {
  async options(query: {
    branchId: string;
    coachId?: string;
    groupId?: string;
    slotIds?: string[];
  }) {
    const { slotIds, ...rest } = query;
    return (
      await http.get<EnrollmentOptions>('/enrollments/options', {
        params: clean({ ...rest, slotIds: slotIds?.length ? slotIds.join(',') : undefined }),
      })
    ).data;
  },
  async quote(body: QuoteRequest) {
    return (await http.post<QuoteResult>('/enrollments/quote', body)).data;
  },
  async create(body: CreateEnrollmentInput) {
    return (await http.post<CreateEnrollmentResult>('/enrollments', body)).data;
  },
  async childServices(childId: string) {
    return (await http.get<ChildServicesView>(`/children/${childId}/services`)).data;
  },
  async expel(childId: string, body: { endDate: string; reason: string }) {
    return (await http.post<ExpelResult>(`/children/${childId}/expel`, body)).data;
  },
  async retryExpulsionDocuments(childId: string, expulsionId: string) {
    return (
      await http.post<ExpulsionView>(`/children/${childId}/expulsions/${expulsionId}/documents`)
    ).data;
  },
};

type RequestAction = 'check' | 'approve' | 'execute' | 'reject' | 'cancel' | 'notify-parent';

export interface ServiceRegistryQuery {
  branchId?: string;
  groupId?: string;
  coachId?: string;
  paymentType?: ServicePaymentType;
  status?: ServiceStatus | 'ALL';
  endingThisMonth?: boolean;
  search?: string;
  /** У1: только дети моих тренеров (закрепления учёта); сужает выборку, не расширяет. */
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ServiceTransfersQuery {
  branchId?: string;
  /** Дата перевода с … по … (`YYYY-MM-DD`). */
  from?: string;
  to?: string;
  mine?: boolean;
  page?: number;
  pageSize?: number;
}

export const servicesApi = {
  /** У1: реестр переводов между группами и филиалами. */
  async transfers(query: ServiceTransfersQuery) {
    return (
      await http.get<ServiceTransferRegistryPage>('/services/transfers', { params: clean(query) })
    ).data;
  },
  /** Реестр абонементов (Р3). */
  async registry(query: ServiceRegistryQuery) {
    return (await http.get<ServiceRegistryPage>('/services', { params: clean(query) })).data;
  },
  async transferPreview(id: string, body: TransferPreviewInput) {
    return (await http.post<TransferPreview>(`/services/${id}/transfer/preview`, body)).data;
  },
  async calendarMismatch() {
    return (await http.get<CalendarMismatchItem[]>('/services/calendar-mismatch')).data;
  },
  async get(id: string) {
    return (await http.get<ServiceDetail>(`/services/${id}`)).data;
  },
  async history(id: string) {
    return (await http.get<ServiceHistoryEntry[]>(`/services/${id}/history`)).data;
  },
  async end(id: string, body: { endDate: string; reason: string }) {
    return (await http.post<ServiceDetail>(`/services/${id}/end`, body)).data;
  },
  async transfer(id: string, body: TransferInput) {
    return (await http.post<ServiceDetail>(`/services/${id}/transfer`, body)).data;
  },
  async requestChange(
    id: string,
    body: ChangeConditionsInput & { effectiveFrom: string; reason: string },
  ) {
    return (await http.post<ServiceDetail>(`/services/${id}/change-requests`, body)).data;
  },
  async requestAction(id: string, requestId: string, action: RequestAction, comment?: string) {
    return (
      await http.post<ServiceDetail>(`/services/${id}/change-requests/${requestId}/${action}`, {
        ...(comment ? { comment } : {}),
      })
    ).data;
  },
};
