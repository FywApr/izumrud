import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { hostOf, viewKind, withExtension } from './library-utils';

export interface ViewerContent {
  contentType: 'FILE' | 'LINK';
  externalUrl: string | null;
  /** contentType пустой — тип неизвестен заранее и определяется по ответу сервера. */
  file: { originalName: string; contentType: string } | null;
}

/**
 * Просмотр и скачивание содержимого материала. Файлы приватные: берутся через API с токеном, превращаются
 * в временный blob-URL (PDF и изображения — на странице). Внешняя ссылка открывается в новой вкладке
 * с rel="noopener noreferrer".
 */
export function MaterialViewer({
  content,
  load,
  queryKey,
  label,
}: {
  content: ViewerContent;
  /** Загрузка файла с авторизацией. */
  load: () => Promise<Blob>;
  queryKey: readonly unknown[];
  /** Для доступных имён кнопок (название материала/версии). */
  label: string;
}) {
  const t = useMessages().lib.viewer;
  const [shown, setShown] = useState(false);
  const file = content.file;
  const typeKnown = Boolean(file?.contentType);
  const blob = useQuery({
    queryKey: [...queryKey, 'blob'],
    queryFn: async () => {
      const data = await load();
      return { data, url: URL.createObjectURL(data) };
    },
    enabled: shown,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const url = blob.data?.url ?? null;
  const blobData = blob.data?.data;
  useEffect(() => {
    // Временный blob-URL освобождается, когда просмотр закрыт или компонент снят.
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);
  const kind = file ? viewKind(file.contentType || blobData?.type || '') : 'none';
  const canView = !typeKnown || kind !== 'none';

  if (content.contentType === 'LINK' && content.externalUrl) {
    return (
      <div className="space-y-1">
        <Button asChild variant="outline" size="sm">
          <a href={content.externalUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden />
            {t.openLink}
            <span className="sr-only">
              {' '}
              {label}, {hostOf(content.externalUrl)}
            </span>
          </a>
        </Button>
        <p className="text-xs text-muted-foreground">
          {hostOf(content.externalUrl)} · {t.linkExternal}
        </p>
      </div>
    );
  }
  if (!file) return null;

  async function download() {
    const b = blobData ?? (await load());
    saveBlob(b, withExtension(file!.originalName, b.type));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canView ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={shown}
            onClick={() => setShown((v) => !v)}
          >
            {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {shown ? t.hide : t.view}
            <span className="sr-only"> {label}</span>
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={() => void download()}>
          <Download aria-hidden />
          {t.download}
          <span className="sr-only"> {label}</span>
        </Button>
      </div>
      {!canView || (shown && blobData && kind === 'none') ? (
        <p className="text-xs text-muted-foreground">{t.noInline}</p>
      ) : null}
      {shown ? (
        <div className="overflow-hidden rounded-lg border bg-muted/30" aria-live="polite">
          {blob.isLoading ? (
            <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t.loading}
            </p>
          ) : blob.isError || !url ? (
            <p role="alert" className="p-4 text-sm text-destructive">
              {t.loadFailed}
            </p>
          ) : kind === 'pdf' ? (
            <iframe
              src={url}
              title={t.pdfTitle(file.originalName)}
              className="h-[70vh] w-full bg-white"
            />
          ) : kind === 'image' ? (
            <img src={url} alt={file.originalName} className="mx-auto max-h-[70vh] max-w-full" />
          ) : (
            <video
              src={url}
              controls
              aria-label={t.videoLabel(file.originalName)}
              className="mx-auto max-h-[70vh] max-w-full"
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
