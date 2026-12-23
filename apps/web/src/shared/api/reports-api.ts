import type {
  BaseReportInfo,
  BaseReportRunRequest,
  ReportCatalog,
  ReportDrillRequest,
  ReportDrillResult,
  ReportExportRequest,
  ReportExportView,
  ReportQuery,
  ReportResult,
  ReportTemplateConfig,
  ReportTemplateView,
} from '@izumrud/shared';
import { http } from './http';

export interface RunPaging {
  page?: number;
  pageSize?: number;
}

export type ExportOutcome =
  { kind: 'file'; blob: Blob; fileName: string } | { kind: 'async'; export: ReportExportView };

/** Имя файла из Content-Disposition (`filename*=UTF-8''…` или `filename="…"`). */
export function fileNameFromDisposition(header: unknown, fallback: string): string {
  if (typeof header !== 'string') return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      return fallback;
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] ?? fallback;
}

const EXPORT_FALLBACK_NAME = 'report.xlsx';

export const reportsApi = {
  async catalog(): Promise<ReportCatalog> {
    return (await http.get<ReportCatalog>('/reports/catalog')).data;
  },
  async baseList(): Promise<BaseReportInfo[]> {
    return (await http.get<BaseReportInfo[]>('/reports/base')).data;
  },
  async baseRun(key: string, body: BaseReportRunRequest): Promise<ReportResult> {
    return (await http.post<ReportResult>(`/reports/base/${encodeURIComponent(key)}/run`, body))
      .data;
  },
  async run(query: ReportQuery, paging: RunPaging = {}): Promise<ReportResult> {
    return (await http.post<ReportResult>('/reports/run', { ...query, ...paging })).data;
  },
  async drill(body: ReportDrillRequest): Promise<ReportDrillResult> {
    return (await http.post<ReportDrillResult>('/reports/drill', body)).data;
  },

  async templates(): Promise<ReportTemplateView[]> {
    return (await http.get<ReportTemplateView[]>('/reports/templates')).data;
  },
  async createTemplate(body: {
    name: string;
    description?: string | null;
    organizationId?: string;
    config: ReportTemplateConfig;
    visibility?: 'PRIVATE';
  }): Promise<ReportTemplateView> {
    return (await http.post<ReportTemplateView>('/reports/templates', body)).data;
  },
  async updateTemplate(
    id: string,
    body: { name?: string; description?: string | null; config?: ReportTemplateConfig },
  ): Promise<ReportTemplateView> {
    return (await http.put<ReportTemplateView>(`/reports/templates/${id}`, body)).data;
  },
  async archiveTemplate(id: string): Promise<void> {
    await http.delete(`/reports/templates/${id}`);
  },
  async runTemplate(
    id: string,
    body: { from?: string; to?: string } & RunPaging,
  ): Promise<ReportResult> {
    return (await http.post<ReportResult>(`/reports/templates/${id}/run`, body)).data;
  },

  /** 200 — готовый файл; 202 — фоновая выгрузка (JSON с `ReportExportView`). */
  async requestExport(body: ReportExportRequest): Promise<ExportOutcome> {
    const res = await http.post<Blob>('/reports/export', body, { responseType: 'blob' });
    if (res.status === 202) {
      const text = await res.data.text();
      return { kind: 'async', export: JSON.parse(text) as ReportExportView };
    }
    return {
      kind: 'file',
      blob: res.data,
      fileName: fileNameFromDisposition(res.headers['content-disposition'], EXPORT_FALLBACK_NAME),
    };
  },
  async exports(): Promise<ReportExportView[]> {
    return (await http.get<ReportExportView[]>('/reports/exports')).data;
  },
  async exportGet(id: string): Promise<ReportExportView> {
    return (await http.get<ReportExportView>(`/reports/exports/${id}`)).data;
  },
  async exportDownload(id: string): Promise<{ blob: Blob; fileName: string }> {
    const res = await http.get<Blob>(`/reports/exports/${id}/download`, { responseType: 'blob' });
    return {
      blob: res.data,
      fileName: fileNameFromDisposition(res.headers['content-disposition'], EXPORT_FALLBACK_NAME),
    };
  },
};
