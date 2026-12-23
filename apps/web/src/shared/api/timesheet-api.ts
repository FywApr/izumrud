import type {
  MyTimesheetView,
  Paginated,
  TimeEntryDetailView,
  TimeEntryStatus,
  TimeEntryView,
  TimesheetReportView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface EntryListQuery {
  employeeId?: string;
  branchId?: string;
  organizationId?: string;
  from?: string;
  to?: string;
  status?: TimeEntryStatus;
  page?: number;
  pageSize?: number;
}

export interface ManualEntryInput {
  employeeId: string;
  branchId: string;
  startedAt: string;
  endedAt: string;
  reason: string;
}

export interface CorrectionInput {
  startedAt?: string;
  endedAt?: string;
  reason: string;
}

export type MyEntries = MyTimesheetView;

/** API учёта рабочего времени (ТЗ 2.5.6; ADR-073). Права и область данных проверяет сервер. */
export const timesheetApi = {
  async checkIn(branchId?: string) {
    return (await http.post<TimeEntryView>('/timesheet/check-in', branchId ? { branchId } : {}))
      .data;
  },
  async checkOut() {
    return (await http.post<TimeEntryView>('/timesheet/check-out')).data;
  },
  async my(query: { from?: string; to?: string } = {}) {
    return (await http.get<MyEntries>('/timesheet/my', { params: clean(query) })).data;
  },
  async report(query: { employeeId?: string; from: string; to: string }) {
    return (await http.get<TimesheetReportView>('/timesheet/report', { params: clean(query) }))
      .data;
  },
  async list(query: EntryListQuery) {
    return (
      await http.get<Paginated<TimeEntryView>>('/timesheet/entries', { params: clean(query) })
    ).data;
  },
  async get(id: string) {
    return (await http.get<TimeEntryDetailView>(`/timesheet/entries/${id}`)).data;
  },
  async createManual(body: ManualEntryInput) {
    return (await http.post<TimeEntryView>('/timesheet/entries', body)).data;
  },
  async correct(id: string, body: CorrectionInput) {
    return (await http.post<TimeEntryDetailView>(`/timesheet/entries/${id}/corrections`, body))
      .data;
  },
};
