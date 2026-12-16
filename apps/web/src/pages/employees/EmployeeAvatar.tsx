import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { initials } from '@/shared/lib/format';

/** Фото сотрудника через API с авторизацией (object URL); без фото — инициалы. */
export function EmployeeAvatar({
  employeeId,
  fullName,
  hasPhoto,
  version,
  canUpload,
}: {
  employeeId: string;
  fullName: string;
  hasPhoto: boolean;
  version: string;
  canUpload?: boolean;
}) {
  const m = useMessages().emp.card;
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const photo = useQuery({
    queryKey: ['employees', employeeId, 'photo', version],
    queryFn: () => employeesApi.photoBlob(employeeId),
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
    mutationFn: (file: File) => employeesApi.uploadPhoto(employeeId, file),
    onSuccess: () => {
      toast.success(m.photoUploaded);
      void queryClient.invalidateQueries({ queryKey: ['employees', employeeId] });
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <div className="relative size-24 shrink-0 sm:size-28">
      <div className="size-full overflow-hidden rounded-2xl bg-accent ring-1 ring-border/60">
        {url ? (
          <img src={url} alt={fullName} className="size-full object-cover" />
        ) : (
          <span
            className="flex size-full items-center justify-center text-2xl font-semibold text-accent-foreground"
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
            className="absolute right-1.5 bottom-1.5 flex size-8 items-center justify-center rounded-full bg-foreground/70 text-white shadow-sm hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={m.photoUpload}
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
