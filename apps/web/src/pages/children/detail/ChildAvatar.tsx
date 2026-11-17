import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { childrenApi } from '@/shared/api/children-api';
import { initials } from '@/shared/lib/format';

/** Фото загружается через API с авторизацией и показывается как object URL (без публичных ссылок). */
export function ChildAvatar({
  childId,
  fullName,
  hasPhoto,
  version,
}: {
  childId: string;
  fullName: string;
  hasPhoto: boolean;
  version: string;
}) {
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

  return (
    <Avatar className="size-16 shrink-0 sm:size-20">
      {url ? <AvatarImage src={url} alt={fullName} className="object-cover" /> : null}
      <AvatarFallback className="bg-accent text-lg font-semibold text-accent-foreground">
        {initials(fullName)}
      </AvatarFallback>
    </Avatar>
  );
}
