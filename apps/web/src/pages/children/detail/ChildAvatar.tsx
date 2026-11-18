import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { initials } from '@/shared/lib/format';

interface ChildAvatarProps {
  childId: string;
  fullName: string;
  hasPhoto: boolean;
  version: string;
  /** Показывать кнопку загрузки фото (право children.update проверяет и сервер). */
  canUpload?: boolean;
}

/**
 * Фото ребёнка: загружается через API с авторизацией и показывается как object URL
 * (без публичных ссылок). Без фото — инициалы, а не случайное изображение.
 */
export function ChildAvatar({ childId, fullName, hasPhoto, version, canUpload }: ChildAvatarProps) {
  const m = useMessages().cp;
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const photo = useQuery({
    queryKey: ['children', childId, 'photo', version],
    queryFn: () => childrenApi.photoBlob(childId),
    enabled: hasPhoto,
    staleTime: Infinity,
  });
  const url = useMemo(() => (photo.data ? URL.createObjectURL(photo.data) : null), [photo.data]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  const upload = useMutation({
    mutationFn: (file: File) => childrenApi.uploadPhoto(childId, file),
    onSuccess: () => {
      toast.success(m.detail.photoUploaded);
      void queryClient.invalidateQueries({ queryKey: ['children', childId] });
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <div className="relative size-24 shrink-0 sm:size-30">
      <div className="size-full overflow-hidden rounded-2xl bg-accent ring-1 ring-border/60">
        {url ? (
          <img src={url} alt={fullName} className="size-full object-cover" />
        ) : (
          <span
            className="flex size-full items-center justify-center text-2xl font-semibold text-accent-foreground sm:text-3xl"
            aria-hidden
          >
            {initials(fullName)}
          </span>
        )}
      </div>
      {canUpload ? (
        <>
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={upload.isPending}
            className="absolute right-1.5 bottom-1.5 flex size-8 items-center justify-center rounded-full bg-foreground/70 text-white shadow-sm backdrop-blur transition hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={m.detail.actions.uploadPhoto}
          >
            {upload.isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Camera className="size-4" aria-hidden />
            )}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) upload.mutate(file);
              event.target.value = '';
            }}
          />
        </>
      ) : null}
    </div>
  );
}
