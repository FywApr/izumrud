import type { ReportExportRequest, ReportExportView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { reportsApi } from '@/shared/api/reports-api';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { EXPORT_POLL_MS, exportErrorMessage, newRequestKey } from './report-utils';

export type ExportSource = Omit<ReportExportRequest, 'requestKey'>;

const isActive = (v: ReportExportView | undefined) =>
  v?.status === 'QUEUED' || v?.status === 'RUNNING';

/**
 * Выгрузка в Excel: небольшой отчёт скачивается сразу (200), большой ставится в очередь (202) —
 * статус опрашивается, пока выгрузка не завершится.
 */
export function useReportExport() {
  const m = useMessages();
  const queryClient = useQueryClient();
  const [queued, setQueued] = useState<ReportExportView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useMutation({
    mutationFn: (source: ExportSource) =>
      reportsApi.requestExport({ ...source, requestKey: newRequestKey() }),
    onMutate: () => {
      setError(null);
      setQueued(null);
    },
    onSuccess: (outcome) => {
      if (outcome.kind === 'file') {
        saveBlob(outcome.blob, outcome.fileName);
        toast.success(m.rep.export.done);
      } else {
        setQueued(outcome.export);
      }
      void queryClient.invalidateQueries({ queryKey: ['reports', 'exports'] });
    },
    onError: (e) => setError(exportErrorMessage(e, m)),
  });

  const status = useQuery({
    queryKey: ['reports', 'export', queued?.id],
    queryFn: () => reportsApi.exportGet((queued as ReportExportView).id),
    enabled: queued !== null,
    refetchInterval: (query) =>
      isActive(query.state.data ?? queued ?? undefined) ? EXPORT_POLL_MS : false,
  });
  const current = status.data ?? queued;

  const download = useMutation({
    mutationFn: (id: string) => reportsApi.exportDownload(id),
    onSuccess: ({ blob, fileName }) => {
      saveBlob(blob, fileName);
      toast.success(m.rep.export.done);
    },
    onError: () => toast.error(m.rep.export.downloadFailed),
  });

  return {
    start: (source: ExportSource) => request.mutate(source),
    isStarting: request.isPending,
    error,
    current,
    pollError: status.isError,
    download: (id: string) => download.mutate(id),
    isDownloading: download.isPending,
    dismiss: () => {
      setQueued(null);
      setError(null);
    },
  };
}
