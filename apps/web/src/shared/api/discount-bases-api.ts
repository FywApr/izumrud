import type {
  DiscountBasisHistory,
  DiscountBasisList,
  DiscountBasisType,
  DiscountBasisView,
} from '@izumrud/shared';
import { http } from './http';

export interface DiscountBasisCreateInput {
  type: DiscountBasisType;
  percent?: string;
  validFrom: string;
  validUntil?: string;
  documentId?: string;
  reason?: string;
  comment?: string;
}

/** `null` очищает поле (процент, срок, документ, причину, комментарий). */
export interface DiscountBasisPatchInput {
  percent?: string | null;
  validFrom?: string;
  validUntil?: string | null;
  documentId?: string | null;
  reason?: string | null;
  comment?: string | null;
  changeReason?: string;
}

const base = (childId: string) => `/children/${childId}/discount-bases`;

/** Основания скидок ребёнка (С1, ADR-090). */
export const discountBasesApi = {
  async list(childId: string, includeArchived: boolean): Promise<DiscountBasisList> {
    return (
      await http.get<DiscountBasisList>(base(childId), {
        params: { includeArchived: includeArchived ? 'true' : 'false' },
      })
    ).data;
  },
  async create(childId: string, body: DiscountBasisCreateInput): Promise<DiscountBasisView> {
    return (await http.post<DiscountBasisView>(base(childId), body)).data;
  },
  async update(
    childId: string,
    rootId: string,
    body: DiscountBasisPatchInput,
  ): Promise<DiscountBasisView> {
    return (await http.patch<DiscountBasisView>(`${base(childId)}/${rootId}`, body)).data;
  },
  async archive(
    childId: string,
    rootId: string,
    body: { changeReason?: string },
  ): Promise<DiscountBasisView> {
    return (await http.post<DiscountBasisView>(`${base(childId)}/${rootId}/archive`, body)).data;
  },
  async history(childId: string, rootId: string): Promise<DiscountBasisHistory> {
    return (await http.get<DiscountBasisHistory>(`${base(childId)}/${rootId}/history`)).data;
  },
};
