import type {
  Paginated,
  RoyaltyBatchResult,
  RoyaltyCalculateRequest,
  RoyaltyCalculateResult,
  RoyaltyDetailView,
  RoyaltyPreviewResult,
  RoyaltyRowView,
  RoyaltyStatus,
  RoyaltySummaryView,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface RoyaltyListQuery {
  organizationId?: string | undefined;
  /** Первый день месяца (ГГГГ-ММ-01). */
  from?: string | undefined;
  to?: string | undefined;
  status?: Exclude<RoyaltyStatus, 'DRAFT'> | undefined;
  overdue?: boolean | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface RoyaltyPaymentInput {
  amount: string;
  paidOn: string;
  method?: string;
  comment?: string;
  requestKey: string;
}

/** Реестр роялти франчайзи (ТЗ 2.5.9, 2.5.12). Права и область проверяет сервер. */
export const royaltyApi = {
  async list(query: RoyaltyListQuery) {
    return (
      await http.get<Paginated<RoyaltyRowView>>('/franchise/royalty/accruals', {
        params: clean(query),
      })
    ).data;
  },
  async summary(organizationId?: string) {
    return (
      await http.get<RoyaltySummaryView>('/franchise/royalty/summary', {
        params: clean({ organizationId }),
      })
    ).data;
  },
  async get(id: string) {
    return (await http.get<RoyaltyDetailView>(`/franchise/royalty/accruals/${id}`)).data;
  },
  async preview(query: RoyaltyCalculateRequest) {
    return (
      await http.get<RoyaltyPreviewResult>('/franchise/royalty/preview', { params: clean(query) })
    ).data;
  },
  async calculate(body: RoyaltyCalculateRequest) {
    return (await http.post<RoyaltyCalculateResult>('/franchise/royalty/accruals/calculate', body))
      .data;
  },
  async calculateAll(month: string) {
    return (
      await http.post<RoyaltyBatchResult>('/franchise/royalty/accruals/calculate-all', {
        month,
      })
    ).data;
  },
  async pay(id: string, body: RoyaltyPaymentInput) {
    return (await http.post<RoyaltyDetailView>(`/franchise/royalty/accruals/${id}/payments`, body))
      .data;
  },
  async reverse(paymentId: string, body: { reason: string; requestKey: string }) {
    return (
      await http.post<RoyaltyDetailView>(`/franchise/royalty/payments/${paymentId}/reverse`, body)
    ).data;
  },
  async adjust(id: string, body: { amount: string; reason: string; requestKey: string }) {
    return (
      await http.post<RoyaltyDetailView>(`/franchise/royalty/accruals/${id}/adjustments`, body)
    ).data;
  },
};
