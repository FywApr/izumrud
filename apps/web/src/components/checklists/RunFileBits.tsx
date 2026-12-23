import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Loader2, Maximize2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { checklistsApi, type RunFileView, type RunKind } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { formatBytes, saveBlob } from '@/shared/lib/files';

/** Превью файла прохождения (авторизованный blob) с просмотром, скачиванием и удалением. */
export function RunFileThumb({
  kind,
  runId,
  file,
  onRemove,
  removing,
}: {
  kind: RunKind;
  runId: string;
  file: RunFileView;
  /** Передаётся, только если пользователь может менять прохождение. */
  onRemove?: () => void;
  removing?: boolean;
}) {
  const t = useMessages().cl.files;
  const image = file.contentType.startsWith('image/');
  const query = useQuery({
    queryKey: ['checklists', 'file', kind, runId, file.id],
    // Файлы приватные: изображение берётся через API с токеном, а в кэш кладётся blob и временный URL для превью.
    queryFn: async () => {
      const blob = await checklistsApi.downloadFile(kind, runId, file.id);
      return { blob, url: URL.createObjectURL(blob) };
    },
    enabled: image,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  });
  const url = query.data?.url ?? null;

  async function download() {
    const blob = query.data?.blob ?? (await checklistsApi.downloadFile(kind, runId, file.id));
    saveBlob(blob, file.originalName);
  }

  return (
    <li
      className="flex w-full min-w-0 flex-col gap-2 rounded-lg border bg-card p-2 sm:w-44"
      data-testid="run-file"
    >
      <div className="flex h-28 items-center justify-center overflow-hidden rounded-md bg-muted">
        {image ? (
          query.isLoading ? (
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t.loading} />
          ) : url ? (
            <img
              src={url}
              alt={file.originalName}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="px-2 text-center text-xs text-muted-foreground">{t.previewError}</span>
          )
        ) : (
          <FileText className="size-8 text-muted-foreground" aria-hidden />
        )}
      </div>
      <p className="truncate text-xs" title={file.originalName}>
        {file.originalName}
        <span className="text-muted-foreground"> · {formatBytes(file.sizeBytes)}</span>
      </p>
      <div className="flex flex-wrap gap-1">
        {image && url ? (
          <Button asChild variant="outline" size="sm" className="h-8">
            <a href={url} target="_blank" rel="noopener noreferrer">
              <Maximize2 aria-hidden />
              {t.open}
              <span className="sr-only"> {file.originalName}</span>
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          onClick={() => void download()}
          aria-label={`${t.download}: ${file.originalName}`}
        >
          <Download aria-hidden />
        </Button>
        {onRemove ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-destructive"
            onClick={onRemove}
            disabled={removing}
            aria-label={`${t.remove}: ${file.originalName}`}
          >
            <Trash2 aria-hidden />
          </Button>
        ) : null}
      </div>
    </li>
  );
}
