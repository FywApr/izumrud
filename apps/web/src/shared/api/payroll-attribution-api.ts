import type {
  AttributionCoachReport,
  AttributionListResponse,
  AttributionReconciliation,
} from '@izumrud/shared';
import { http } from './http';

export interface AttributionQuery {
  month?: string;
  branchId?: string;
  organizationId?: string;
}

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

/** Атрибуция оплат тренеру (ТЗ 2.3.10). Только чтение; суммы — строки, арифметики на клиенте нет. */
export const payrollAttributionApi = {
  async list(q: AttributionQuery) {
    return (await http.get<AttributionListResponse>('/payroll/attribution', { params: clean(q) }))
      .data;
  },
  async coach(coachId: string, month?: string) {
    return (
      await http.get<AttributionCoachReport>(`/payroll/attribution/coaches/${coachId}`, {
        params: clean({ month }),
      })
    ).data;
  },
  async mine(month?: string) {
    return (
      await http.get<AttributionCoachReport>('/payroll/attribution/me', {
        params: clean({ month }),
      })
    ).data;
  },
  async reconciliation(q: AttributionQuery) {
    return (
      await http.get<AttributionReconciliation>('/payroll/attribution/reconciliation', {
        params: clean(q),
      })
    ).data;
  },
};
