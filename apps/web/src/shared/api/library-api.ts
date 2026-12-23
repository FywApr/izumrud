import type {
  LibraryAudience,
  LibraryCategoryView,
  LibraryMaterialDetailView,
  LibraryMaterialKind,
  LibraryMaterialView,
  Paginated,
} from '@izumrud/shared';
import { http } from './http';

const clean = <T extends object>(query: T) =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  );

export interface MaterialListQuery {
  q?: string;
  kind?: LibraryMaterialKind;
  categoryId?: string;
  audience?: LibraryAudience;
  scope?: 'NETWORK' | 'ORGANIZATION';
  archived?: boolean;
  page?: number;
  pageSize?: number;
}

export interface MaterialCreateInput {
  kind: LibraryMaterialKind;
  title: string;
  organizationId?: string | null;
  categoryId?: string | null;
  description?: string | null;
  audiences?: LibraryAudience[];
}

export type MaterialUpdateInput = Partial<Omit<MaterialCreateInput, 'organizationId'>>;

/** Версия: ровно одно из `file` / `externalUrl` (контракт API). */
export interface VersionInput {
  file?: File;
  externalUrl?: string;
  changeNote?: string;
}

/** API единой библиотеки (ТЗ 2.5.6, 2.5.12; ADR-071). Права и область данных проверяет сервер. */
export const libraryApi = {
  async listCategories(query: { archived?: boolean } = {}) {
    return (await http.get<LibraryCategoryView[]>('/library/categories', { params: clean(query) }))
      .data;
  },
  async createCategory(body: { title: string; organizationId?: string | null }) {
    return (await http.post<LibraryCategoryView>('/library/categories', body)).data;
  },
  async archiveCategory(id: string) {
    return (await http.post<LibraryCategoryView>(`/library/categories/${id}/archive`)).data;
  },
  async restoreCategory(id: string) {
    return (await http.post<LibraryCategoryView>(`/library/categories/${id}/restore`)).data;
  },
  async listMaterials(query: MaterialListQuery) {
    return (
      await http.get<Paginated<LibraryMaterialView>>('/library/materials', {
        params: clean(query),
      })
    ).data;
  },
  async getMaterial(id: string) {
    return (await http.get<LibraryMaterialDetailView>(`/library/materials/${id}`)).data;
  },
  async createMaterial(body: MaterialCreateInput) {
    return (await http.post<LibraryMaterialDetailView>('/library/materials', body)).data;
  },
  async updateMaterial(id: string, body: MaterialUpdateInput) {
    return (await http.patch<LibraryMaterialDetailView>(`/library/materials/${id}`, body)).data;
  },
  async setArchived(id: string, archived: boolean) {
    return (
      await http.post<LibraryMaterialDetailView>(
        `/library/materials/${id}/${archived ? 'archive' : 'restore'}`,
      )
    ).data;
  },
  async publishVersion(id: string, input: VersionInput) {
    const form = new FormData();
    if (input.file) form.append('file', input.file);
    if (input.externalUrl) form.append('externalUrl', input.externalUrl);
    if (input.changeNote) form.append('changeNote', input.changeNote);
    return (await http.post<LibraryMaterialDetailView>(`/library/materials/${id}/versions`, form))
      .data;
  },
  /** Файл версии через API с авторизацией (публичных ссылок нет); без номера — текущая версия. */
  async download(id: string, version?: number): Promise<Blob> {
    const url =
      version === undefined
        ? `/library/materials/${id}/download`
        : `/library/materials/${id}/versions/${version}/download`;
    return (await http.get<Blob>(url, { responseType: 'blob' })).data;
  },
};
