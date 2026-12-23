import type { AttachmentView } from '@izumrud/shared';
import { useMutation } from '@tanstack/react-query';
import { Download, Paperclip, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import { franchiseNetworkApi, type AttachmentOwner } from '@/shared/api/franchise-network-api';
import { useMessages } from '@/shared/i18n';
import { formatBytes, saveBlob } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';

const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Вложения вкладок карточки: список, загрузка и скачивание через API с авторизацией (публичных ссылок нет).
 * Кнопки загрузки/удаления показываются только при переданных правах — сервер проверяет их повторно.
 */
export function Attachments({
  owner,
  items,
  canUpload,
  canRemove,
  onChanged,
  inputId,
}: {
  owner: AttachmentOwner;
  items: AttachmentView[];
  canUpload: boolean;
  canRemove?: boolean;
  onChanged: () => void;
  inputId: string;
}) {
  const t = useMessages().frn.attachments;
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: (f: File) => franchiseNetworkApi.uploadFile(owner, f),
    onSuccess: () => {
      toast.success(t.uploaded);
      onChanged();
    },
    onError: (e) => setError(actionErrorMessage(e, t.uploadFailed)),
    onSettled: () => {
      if (input.current) input.current.value = '';
    },
  });
  const remove = useMutation({
    mutationFn: (fileId: string) => franchiseNetworkApi.removeTerritoryFile(owner.id, fileId),
    onSuccess: () => {
      toast.success(t.removed);
      onChanged();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.uploadFailed)),
  });

  async function download(f: AttachmentView) {
    try {
      saveBlob(await franchiseNetworkApi.downloadFile(owner, f.id), f.originalName);
    } catch (e) {
      toast.error(actionErrorMessage(e, t.downloadFailed));
    }
  }

  return (
    <div className="space-y-2">
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="attachments">
          {items.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium break-all">{f.originalName}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(f.sizeBytes)} · {formatDateTime(f.createdAt)}
                </p>
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t.downloadLabel(f.originalName)}
                  onClick={() => void download(f)}
                >
                  <Download aria-hidden />
                  {t.download}
                </Button>
                {canRemove ? (
                  <ConfirmDialog
                    destructive
                    title={t.removeTitle}
                    description={t.removeText}
                    confirmLabel={t.remove}
                    onConfirm={() => remove.mutateAsync(f.id).catch(() => undefined)}
                    trigger={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t.removeLabel(f.originalName)}
                      >
                        <Trash2 aria-hidden />
                        {t.remove}
                      </Button>
                    }
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canUpload ? (
        <div className="space-y-1">
          <input
            ref={input}
            id={inputId}
            type="file"
            className="sr-only"
            aria-label={t.add}
            data-testid={inputId}
            onChange={(e) => {
              setError(null);
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > MAX_BYTES) return setError(t.tooLarge);
              upload.mutate(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={upload.isPending}
            onClick={() => input.current?.click()}
          >
            <Paperclip aria-hidden />
            {upload.isPending ? t.adding : t.add}
          </Button>
          <p className="text-xs text-muted-foreground">{t.hint}</p>
          {error ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
