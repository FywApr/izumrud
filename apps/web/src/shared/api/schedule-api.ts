import type {
  AttendanceChangeView,
  AttendanceMarkInput,
  CancelLessonInput,
  ConflictCheckResult,
  GroupChildRow,
  GroupDetail,
  GroupHistoryItem,
  GroupListQuery,
  GroupListResponse,
  GroupTariffOverrideView,
  GroupTariffRow,
  HallCard,
  HolidayView,
  LessonDetail,
  LessonRoster,
  OneOffLessonInput,
  RescheduleInput,
  ScheduleQuery,
  ScheduleResponse,
  SlotImpact,
  TimesheetQuery,
  TimesheetResponse,
  TransferRequestInput,
  TransferRequestStatus,
  TransferRequestView,
  TrialAnalyticsQuery,
  TrialAnalyticsResponse,
  TrialBookingInput,
  TrialBookingView,
  TrialFeedbackInput,
  TrialFeedbackView,
  TrialStatus,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface GroupTariffs {
  rows: GroupTariffRow[];
  history: GroupTariffOverrideView[];
}

/** Реестр и карточка группы (ТЗ 2.1.18, 2.1.19). */
export const groupsRegistryApi = {
  async list(query: GroupListQuery) {
    return (await http.get<GroupListResponse>('/group-registry', { params: clean(query) })).data;
  },
  async card(id: string) {
    return (await http.get<GroupDetail>(`/groups/${id}/card`)).data;
  },
  async children(id: string) {
    return (await http.get<GroupChildRow[]>(`/groups/${id}/children`)).data;
  },
  async tariffs(id: string) {
    return (await http.get<GroupTariffs>(`/groups/${id}/tariffs`)).data;
  },
  async addOverride(
    id: string,
    body: { tariffId: string; mode: 'ALLOW' | 'EXCLUDE'; reason: string },
  ) {
    return (await http.post<GroupTariffs>(`/groups/${id}/tariff-overrides`, body)).data;
  },
  async revokeOverride(id: string, overrideId: string, reason: string) {
    return (
      await http.post<GroupTariffs>(`/groups/${id}/tariff-overrides/${overrideId}/revoke`, {
        reason,
      })
    ).data;
  },
  async history(id: string) {
    return (await http.get<GroupHistoryItem[]>(`/groups/${id}/history`)).data;
  },
  async slotImpact(id: string, slotId: string) {
    return (await http.get<SlotImpact>(`/groups/${id}/slots/${slotId}/impact`)).data;
  },
  async coachUsers(branchId: string) {
    return (
      await http.get<{ id: string; fullName: string }[]>('/coach-user-candidates', {
        params: { branchId },
      })
    ).data;
  },
};

/** Календарь, исключения, заявки на перенос, праздники, карточка зала (ТЗ 2.1.20–2.1.23). */
export const scheduleApi = {
  async lessons(query: ScheduleQuery) {
    return (await http.get<ScheduleResponse>('/schedule/lessons', { params: clean(query) })).data;
  },
  async lesson(id: string) {
    return (await http.get<LessonDetail>(`/schedule/lessons/${id}`)).data;
  },
  async create(body: OneOffLessonInput) {
    return (await http.post<LessonDetail>('/schedule/lessons', body)).data;
  },
  async conflicts(body: {
    hallId: string;
    coachId: string;
    date: string;
    startTime: string;
    endTime: string;
    excludeLessonId?: string;
  }) {
    return (await http.post<ConflictCheckResult>('/schedule/conflicts', body)).data;
  },
  async cancel(id: string, body: CancelLessonInput) {
    return (await http.post<LessonDetail>(`/schedule/lessons/${id}/cancel`, body)).data;
  },
  async holiday(id: string, reason: string) {
    return (await http.post<LessonDetail>(`/schedule/lessons/${id}/holiday`, { reason })).data;
  },
  async reschedule(id: string, body: RescheduleInput) {
    return (await http.post<LessonDetail>(`/schedule/lessons/${id}/reschedule`, body)).data;
  },
  async replacement(id: string, body: RescheduleInput) {
    return (await http.post<LessonDetail>(`/schedule/lessons/${id}/replacement`, body)).data;
  },
  async requestTransfer(id: string, body: TransferRequestInput) {
    return (await http.post<TransferRequestView>(`/schedule/lessons/${id}/transfer-requests`, body))
      .data;
  },
  async transfers(query: { status?: TransferRequestStatus; branchId?: string; mine?: boolean }) {
    return (
      await http.get<TransferRequestView[]>('/schedule/transfer-requests', { params: clean(query) })
    ).data;
  },
  async approve(id: string, comment?: string) {
    return (
      await http.post<TransferRequestView>(`/schedule/transfer-requests/${id}/approve`, { comment })
    ).data;
  },
  async reject(id: string, comment: string) {
    return (
      await http.post<TransferRequestView>(`/schedule/transfer-requests/${id}/reject`, { comment })
    ).data;
  },
  async cancelTransfer(id: string) {
    return (await http.post<TransferRequestView>(`/schedule/transfer-requests/${id}/cancel`)).data;
  },
  async holidays(query: { organizationId?: string; year?: number }) {
    return (await http.get<HolidayView[]>('/schedule/holidays', { params: clean(query) })).data;
  },
  async addHoliday(body: { organizationId: string; date: string; name: string }) {
    return (
      await http.post<{ holiday: HolidayView; lessonsMarked: number; lessonsWithMarks: number }>(
        '/schedule/holidays',
        body,
      )
    ).data;
  },
  async archiveHoliday(id: string) {
    return (
      await http.post<{ restored: number; skipped: number }>(`/schedule/holidays/${id}/archive`)
    ).data;
  },
  async hall(id: string, period: { from?: string; to?: string } = {}) {
    return (await http.get<HallCard>(`/schedule/halls/${id}`, { params: clean(period) })).data;
  },
};

/** Посещаемость и табель (ТЗ 2.1.21, 2.1.24). */
export const attendanceApi = {
  async roster(lessonId: string) {
    return (await http.get<LessonRoster>(`/attendance/lessons/${lessonId}`)).data;
  },
  async mark(lessonId: string, body: AttendanceMarkInput) {
    return (await http.post<LessonRoster>(`/attendance/lessons/${lessonId}/marks`, body)).data;
  },
  async history(query: {
    lessonId?: string;
    childId?: string;
    branchId?: string;
    from?: string;
    to?: string;
  }) {
    return (await http.get<AttendanceChangeView[]>('/attendance/history', { params: clean(query) }))
      .data;
  },
  async timesheet(query: TimesheetQuery) {
    return (await http.get<TimesheetResponse>('/attendance/timesheet', { params: clean(query) }))
      .data;
  },
  async exportTimesheet(query: TimesheetQuery) {
    return (
      await http.get<Blob>('/attendance/timesheet/export', {
        params: clean(query),
        responseType: 'blob',
      })
    ).data;
  },
};

/** Пробные занятия, обратная связь, аналитика (ТЗ 2.1.25–2.1.27). */
export const trialsApi = {
  async list(query: {
    branchId?: string;
    childId?: string;
    coachId?: string;
    status?: TrialStatus;
    from?: string;
    to?: string;
  }) {
    return (await http.get<TrialBookingView[]>('/trials', { params: clean(query) })).data;
  },
  async book(body: TrialBookingInput) {
    return (await http.post<TrialBookingView>('/trials', body)).data;
  },
  async cancel(id: string, reason: string) {
    return (await http.post<TrialBookingView>(`/trials/${id}/cancel`, { reason })).data;
  },
  async feedback(id: string) {
    return (await http.get<TrialFeedbackView>(`/trials/${id}/feedback`)).data;
  },
  async saveFeedback(id: string, body: TrialFeedbackInput) {
    return (await http.post<TrialFeedbackView>(`/trials/${id}/feedback`, body)).data;
  },
  async analytics(query: TrialAnalyticsQuery) {
    return (await http.get<TrialAnalyticsResponse>('/trials/analytics', { params: clean(query) }))
      .data;
  },
};
