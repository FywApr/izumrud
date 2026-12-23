import type { ReportExportStatus } from '@izumrud/shared';
import { REPORT_LIMITS } from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { reportsApi } from '@/shared/api/reports-api';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';
import { fill } from './report-utils';

const VARIANT: Record<ReportExportStatus, 'secondary' | 'destructive' | 'outline'> = {
  QUEUED: 'outline',
  RUNNING: 'outline',
  DONE: 'secondary',
  FAILED: 'destructive',
};

/** «Мои выгрузки»: фоновые Excel-выгрузки текущего пользователя. */
export function ExportsList() {
  const m = useMessages();
  const t = m.rep.export;
  const list = useQuery({
    queryKey: ['reports', 'exports'],
    queryFn: () => reportsApi.exports(),
    refetchInterval: (q) =>
      q.state.data?.some((e) => e.status === 'QUEUED' || e.status === 'RUNNING') ? 3000 : false,
  });
  const download = useMutation({
    mutationFn: (id: string) => reportsApi.exportDownload(id),
    onSuccess: ({ blob, fileName }) => saveBlob(blob, fileName),
    onError: () => toast.error(t.downloadFailed),
  });

  return (
    <section className="space-y-3" aria-label={t.myTitle}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {fill(t.myText, { n: REPORT_LIMITS.syncExportRows })}
        </p>
        <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
          <RotateCw aria-hidden />
          {t.refresh}
        </Button>
      </div>
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <EmptyState title={t.myEmptyTitle} description={t.myEmptyText} />
      ) : (
        <div className="surface overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t.myTitle}</caption>
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.colTitle}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.colStatus}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.colRows}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.colCreated}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.colActions}
                </th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="px-3 py-2">{e.title}</td>
                  <td className="px-3 py-2">
                    <Badge variant={VARIANT[e.status]}>{t[`status${e.status}` as const]}</Badge>
                    {e.status === 'FAILED' && e.error ? (
                      <span className="ml-2 text-xs text-destructive">{e.error}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{e.rowCount ?? '—'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                  <td className="px-3 py-2">
                    {e.status === 'DONE' && e.downloadable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={download.isPending}
                        aria-label={`${t.download}: ${e.title}`}
                        onClick={() => download.mutate(e.id)}
                      >
                        <Download aria-hidden />
                        {t.download}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
