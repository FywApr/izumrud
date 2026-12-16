import type {
  AnalyticsSettingsView,
  ClientWorkReport,
  ClientWorkSeries,
  CoachDashboard,
  CoachesAnalyticsQuery,
  CoachMetricsReport,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface ClientWorkQuery {
  from: string;
  to: string;
  branchId?: string;
  adminId?: string;
  organizationId?: string;
}

export interface SeriesQuery {
  fromMonth: string;
  toMonth: string;
  branchId?: string;
  adminId?: string;
  organizationId?: string;
}

/** Фильтры сводки тренеров (ТЗ 2.3.9) — контракт `@izumrud/shared`. */
export type CoachesQuery = CoachesAnalyticsQuery;

/** Период дашборда тренера (GET /analytics/coaches/me, /analytics/coaches/:id/dashboard). */
export interface CoachDashboardQuery {
  from: string;
  to: string;
  branchId?: string;
  organizationId?: string;
}

export interface AnalyticsSettingsInput {
  retentionTargetPercent: string;
  lowAttendanceRiskEnabled: boolean;
  noMedicalClearanceRiskEnabled: boolean;
}

export const analyticsApi = {
  async clientWork(query: ClientWorkQuery): Promise<ClientWorkReport> {
    return (await http.get<ClientWorkReport>('/analytics/client-work', { params: clean(query) }))
      .data;
  },
  async series(query: SeriesQuery): Promise<ClientWorkSeries> {
    return (
      await http.get<ClientWorkSeries>('/analytics/client-work/series', { params: clean(query) })
    ).data;
  },
  async settings(organizationId: string): Promise<AnalyticsSettingsView> {
    return (
      await http.get<AnalyticsSettingsView>('/analytics/settings', { params: { organizationId } })
    ).data;
  },
  async updateSettings(
    organizationId: string,
    body: AnalyticsSettingsInput,
  ): Promise<AnalyticsSettingsView> {
    return (
      await http.put<AnalyticsSettingsView>('/analytics/settings', body, {
        params: { organizationId },
      })
    ).data;
  },
  async coaches(query: CoachesQuery): Promise<CoachMetricsReport> {
    return (await http.get<CoachMetricsReport>('/analytics/coaches', { params: clean(query) }))
      .data;
  },
  /** Индивидуальный дашборд тренера (ТЗ 2.3.8) для руководства в области. */
  async coachDashboard(id: string, query: CoachDashboardQuery): Promise<CoachDashboard> {
    return (
      await http.get<CoachDashboard>(`/analytics/coaches/${encodeURIComponent(id)}/dashboard`, {
        params: clean(query),
      })
    ).data;
  },
  /** «Мой дашборд» тренера (ТЗ 2.3.8); 404 — учётная запись не связана с тренером. */
  async myCoachDashboard(query: CoachDashboardQuery): Promise<CoachDashboard> {
    return (await http.get<CoachDashboard>('/analytics/coaches/me', { params: clean(query) })).data;
  },
};
