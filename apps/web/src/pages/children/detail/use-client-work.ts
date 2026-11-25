import { useQuery } from '@tanstack/react-query';
import { clientWorkApi } from '@/shared/api/care-api';

/** Данные «Работа с семьёй» ребёнка (общий ключ для summary и карточки). */
export function useClientWork(childId: string) {
  return useQuery({
    queryKey: ['children', childId, 'client-work'],
    queryFn: () => clientWorkApi.view(childId),
    retry: false,
  });
}
