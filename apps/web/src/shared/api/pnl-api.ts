import type {
  ExpenseAllocationMethod,
  ExpenseAllocationSettingView,
  ExpenseCategoryCreateRequest,
  ExpenseCategoryUpdateRequest,
  ExpenseCategoryView,
  ExpenseCreateResult,
  ExpenseListQuery,
  ExpenseListResult,
  ExpenseView,
  PnlCorrectionsMode,
  PnlCorrectionsResult,
  PnlDrillQuery,
  PnlDrillResult,
  PnlFixationView,
  PnlQuery,
  PnlReport,
  PnlRevenueReport,
} from '@izumrud/shared';
import { http } from './http';
import { fileNameFromDisposition } from './reports-api';

/** Параметры без пустых значений (пустая строка = «не задано»). */
function clean<T extends object>(q: T): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = v as string | number;
  }
  return out;
}

export interface ExpenseCreateInput {
  organizationId?: string;
  branchId?: string;
  categoryId: string;
  period: string;
  expenseDate: string;
  amount: string;
  basis: string;
  requestKey: string;
  acknowledgeDuplicate?: boolean;
}

export const pnlApi = {
  async report(q: PnlQuery): Promise<PnlReport> {
    return (await http.get<PnlReport>('/pnl', { params: clean(q) })).data;
  },
  async revenue(q: PnlQuery): Promise<PnlRevenueReport> {
    return (await http.get<PnlRevenueReport>('/pnl/revenue-report', { params: clean(q) })).data;
  },
  async revenueExcel(q: PnlQuery): Promise<{ blob: Blob; fileName: string }> {
    const res = await http.get<Blob>('/pnl/revenue-report/excel', {
      params: clean(q),
      responseType: 'blob',
    });
    return {
      blob: res.data,
      fileName: fileNameFromDisposition(res.headers['content-disposition'], 'pnl-revenue.xlsx'),
    };
  },
  async pnlExcel(q: PnlQuery): Promise<{ blob: Blob; fileName: string }> {
    const res = await http.get<Blob>('/pnl/excel', { params: clean(q), responseType: 'blob' });
    return {
      blob: res.data,
      fileName: fileNameFromDisposition(res.headers['content-disposition'], 'pnl.xlsx'),
    };
  },
  async drill(q: PnlDrillQuery): Promise<PnlDrillResult> {
    return (await http.get<PnlDrillResult>('/pnl/drill', { params: clean(q) })).data;
  },
  async corrections(
    q: PnlQuery & { mode: PnlCorrectionsMode; page?: number; pageSize?: number },
  ): Promise<PnlCorrectionsResult> {
    return (await http.get<PnlCorrectionsResult>('/pnl/corrections', { params: clean(q) })).data;
  },
  async fix(body: {
    organizationId?: string;
    month: string;
    requestKey: string;
  }): Promise<PnlFixationView> {
    return (await http.post<PnlFixationView>('/pnl/fixations', body)).data;
  },
  async allocation(organizationId?: string): Promise<ExpenseAllocationSettingView> {
    return (
      await http.get<ExpenseAllocationSettingView>('/pnl/allocation-settings', {
        params: clean({ organizationId }),
      })
    ).data;
  },
  async saveAllocation(body: {
    organizationId?: string;
    method: ExpenseAllocationMethod | null;
    enabled: boolean;
  }): Promise<ExpenseAllocationSettingView> {
    return (await http.put<ExpenseAllocationSettingView>('/pnl/allocation-settings', body)).data;
  },
};

export const expensesApi = {
  async list(q: ExpenseListQuery): Promise<ExpenseListResult> {
    return (await http.get<ExpenseListResult>('/expenses', { params: clean(q) })).data;
  },
  async get(id: string): Promise<ExpenseView> {
    return (await http.get<ExpenseView>(`/expenses/${id}`)).data;
  },
  async create(input: ExpenseCreateInput, file: File): Promise<ExpenseCreateResult> {
    const form = new FormData();
    for (const [k, v] of Object.entries(input)) {
      if (v === undefined || v === null || v === '') continue;
      form.append(k, String(v));
    }
    form.append('file', file);
    return (await http.post<ExpenseCreateResult>('/expenses', form)).data;
  },
  async reverse(id: string, body: { reason: string; requestKey: string }): Promise<unknown> {
    return (await http.post(`/expenses/${id}/reverse`, body)).data;
  },
  async file(id: string): Promise<{ blob: Blob; fileName: string }> {
    const res = await http.get<Blob>(`/expenses/${id}/file`, { responseType: 'blob' });
    return {
      blob: res.data,
      fileName: fileNameFromDisposition(res.headers['content-disposition'], 'expense-file'),
    };
  },
  async categories(
    organizationId: string | undefined,
    includeArchived: boolean,
  ): Promise<ExpenseCategoryView[]> {
    return (
      await http.get<ExpenseCategoryView[]>('/expense-categories', {
        params: clean({ organizationId, includeArchived: includeArchived ? 'true' : '' }),
      })
    ).data;
  },
  async createCategory(body: ExpenseCategoryCreateRequest): Promise<ExpenseCategoryView> {
    return (await http.post<ExpenseCategoryView>('/expense-categories', body)).data;
  },
  async updateCategory(
    id: string,
    body: ExpenseCategoryUpdateRequest,
  ): Promise<ExpenseCategoryView> {
    return (await http.patch<ExpenseCategoryView>(`/expense-categories/${id}`, body)).data;
  },
};
