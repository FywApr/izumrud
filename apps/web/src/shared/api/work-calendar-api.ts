import { http } from './http';

/** Исключение рабочего календаря (GET/PUT /organizations/:id/work-calendar); дата — ГГГГ-ММ-ДД. */
export interface WorkCalendarDayView {
  date: string;
  isWorkingDay: boolean;
  note: string | null;
}

export interface WorkCalendarDayInput {
  date: string;
  isWorkingDay: boolean;
  note?: string;
}

export const workCalendarApi = {
  async list(organizationId: string) {
    return (await http.get<WorkCalendarDayView[]>(`/organizations/${organizationId}/work-calendar`))
      .data;
  },
  async set(organizationId: string, body: WorkCalendarDayInput) {
    return (await http.put(`/organizations/${organizationId}/work-calendar`, body)).data;
  },
};
