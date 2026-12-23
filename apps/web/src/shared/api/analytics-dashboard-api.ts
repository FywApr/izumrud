import type {
  CapacityRanking,
  EmployeeCategory,
  EmployeesAnalyticsDashboard,
  KpiBranchAnalytics,
  KpiBranchTable,
  KpiChildDrillResult,
  KpiDashboard,
  KpiFinanceBlock,
  KpiGroupTable,
  KpiSnapshotInfo,
  KpiSnapshotView,
  Paginated,
  TrialsAnalyticsView,
} from '@izumrud/shared';
import { http } from './http';

/** Период и область панели KPI (ТЗ 2.5.2): `from`/`to` — ГГГГ-ММ-ДД, организация и филиал — необязательны. */
export interface KpiParams {
  from: string;
  to: string;
  organizationId?: string | undefined;
  branchId?: string | undefined;
}

export interface PagedParams extends KpiParams {
  page?: number;
  pageSize?: number;
}

export interface CapacityRankingParams {
  from: string;
  to: string;
  organizationId?: string | undefined;
  loadThresholdPercent?: number | undefined;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export const analyticsDashboardApi = {
  async dashboard(p: KpiParams): Promise<KpiDashboard> {
    return (await http.get<KpiDashboard>('/analytics/dashboard', { params: clean(p) })).data;
  },
  async branches(p: KpiParams): Promise<KpiBranchTable> {
    return (await http.get<KpiBranchTable>('/analytics/dashboard/branches', { params: clean(p) }))
      .data;
  },
  async groups(p: PagedParams): Promise<KpiGroupTable> {
    return (await http.get<KpiGroupTable>('/analytics/dashboard/groups', { params: clean(p) }))
      .data;
  },
  async finance(p: KpiParams): Promise<KpiFinanceBlock> {
    return (await http.get<KpiFinanceBlock>('/analytics/dashboard/finance', { params: clean(p) }))
      .data;
  },
  /** Детализация-список: путь и параметры берутся из `KpiDrill.target` ответа дашборда. */
  async childDrill(
    endpoint: string,
    params: Record<string, string>,
    page: number,
    pageSize: number,
  ): Promise<KpiChildDrillResult> {
    return (
      await http.get<KpiChildDrillResult>(endpoint, { params: { ...params, page, pageSize } })
    ).data;
  },
  async capacityRanking(p: CapacityRankingParams): Promise<CapacityRanking> {
    return (
      await http.get<CapacityRanking>('/analytics/branches/capacity-ranking', {
        params: clean(p),
      })
    ).data;
  },
  async branchAnalytics(id: string, p: KpiParams): Promise<KpiBranchAnalytics> {
    return (
      await http.get<KpiBranchAnalytics>(`/analytics/branches/${encodeURIComponent(id)}`, {
        params: clean(p),
      })
    ).data;
  },
  async employees(
    p: KpiParams & { category?: EmployeeCategory },
  ): Promise<EmployeesAnalyticsDashboard> {
    return (
      await http.get<EmployeesAnalyticsDashboard>('/analytics/employees', { params: clean(p) })
    ).data;
  },
  async trials(p: KpiParams): Promise<TrialsAnalyticsView> {
    return (await http.get<TrialsAnalyticsView>('/analytics/trials', { params: clean(p) })).data;
  },
  /** Снимки KPI (ТЗ 2.5.8): фиксация — неизменяемая версия организации за месяц. */
  async createSnapshot(body: {
    organizationId?: string | undefined;
    month: string;
    requestKey: string;
  }): Promise<KpiSnapshotView> {
    return (await http.post<KpiSnapshotView>('/analytics/snapshots', clean(body))).data;
  },
  async snapshots(q: {
    organizationId?: string | undefined;
    month?: string | undefined;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<KpiSnapshotInfo>> {
    return (
      await http.get<Paginated<KpiSnapshotInfo>>('/analytics/snapshots', { params: clean(q) })
    ).data;
  },
  async snapshot(id: string): Promise<KpiSnapshotView> {
    return (await http.get<KpiSnapshotView>(`/analytics/snapshots/${encodeURIComponent(id)}`)).data;
  },
};
