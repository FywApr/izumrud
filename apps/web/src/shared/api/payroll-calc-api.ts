import type {
  PayType,
  PayoutStatus,
  PayrollCommentView,
  PayrollCorrectionView,
  PayrollItemKind,
  PayrollOneOffView,
  PayrollPeriodView,
  PayrollRunView,
  PayrollStatementDetail,
  PayrollStatementListResponse,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface StatementsQuery {
  organizationId: string;
  employeeId?: string;
  departmentId?: string;
  positionId?: string;
  branchId?: string;
  payType?: PayType;
  status?: 'UNRESOLVED' | 'OK';
  /** Статус выплаты (B9): фильтр сервера. */
  payoutStatus?: PayoutStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface OneOffInput {
  organizationId: string;
  employeeId: string;
  month: string;
  kind: PayrollItemKind;
  amount: string;
  reason: string;
  itemTypeId?: string;
  /** З4: «Корректировка ваучера за месяц» — ручная сумма, без типа из справочника (нужно payroll.corrections.manage). */
  voucherAdjustment?: boolean;
  requestKey: string;
}

export interface CorrectionInput {
  lineKey: string;
  newAmount: string;
  reason: string;
  requestKey: string;
}

/** Расчёт зарплаты (ТЗ 2.3.11–2.3.17, B8). Суммы — строки с сервера; арифметики на клиенте нет. */
export const payrollCalcApi = {
  async period(organizationId: string, month: string) {
    return (
      await http.get<PayrollPeriodView>(`/payroll/periods/${month}`, { params: { organizationId } })
    ).data;
  },
  /** 201 — новый запуск, 200 — повтор без нового запуска (`reused`). */
  async run(organizationId: string, month: string, requestKey: string) {
    return (
      await http.post<PayrollRunView>(`/payroll/periods/${month}/runs`, {
        organizationId,
        requestKey,
      })
    ).data;
  },
  async submit(organizationId: string, month: string) {
    return (
      await http.post<PayrollPeriodView>(`/payroll/periods/${month}/submit`, { organizationId })
    ).data;
  },
  async approve(organizationId: string, month: string) {
    return (
      await http.post<PayrollPeriodView>(`/payroll/periods/${month}/approve`, { organizationId })
    ).data;
  },
  async returnToDraft(organizationId: string, month: string, reason: string) {
    return (
      await http.post<PayrollPeriodView>(`/payroll/periods/${month}/return`, {
        organizationId,
        reason,
      })
    ).data;
  },
  async statements(month: string, q: StatementsQuery) {
    return (
      await http.get<PayrollStatementListResponse>(`/payroll/periods/${month}/statements`, {
        params: clean(q),
      })
    ).data;
  },
  async statement(id: string) {
    return (await http.get<PayrollStatementDetail>(`/payroll/statements/${id}`)).data;
  },
  async createOneOff(body: OneOffInput) {
    return (await http.post<PayrollOneOffView>('/payroll/one-off-items', body)).data;
  },
  async cancelOneOff(id: string, reason: string) {
    return (await http.post<PayrollOneOffView>(`/payroll/one-off-items/${id}/cancel`, { reason }))
      .data;
  },
  async createCorrection(statementId: string, body: CorrectionInput) {
    return (
      await http.post<PayrollCorrectionView>(`/payroll/statements/${statementId}/corrections`, body)
    ).data;
  },
  async addComment(statementId: string, text: string) {
    return (
      await http.post<PayrollCommentView>(`/payroll/statements/${statementId}/comments`, { text })
    ).data;
  },
};
