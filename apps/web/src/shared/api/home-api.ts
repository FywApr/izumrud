import type { AccountingSummary, HomeSummary } from '@izumrud/shared';
import { http } from './http';

/** Главная под роль (Д5) и счётчики сотрудника учёта (У1). Только агрегаты, без чувствительных данных. */
export const homeApi = {
  async summary() {
    return (await http.get<HomeSummary>('/home/summary')).data;
  },
};

export const accountingSummaryApi = {
  async summary() {
    return (await http.get<AccountingSummary>('/tasks/accounting/summary')).data;
  },
};
