import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Medal, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { tariffsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

/**
 * Справочник категорий тренеров (ТЗ 2.2.3): цена индивидуального и дополнительного занятия
 * задаётся по категории внутри одного тарифа. Ведётся на уровне сети (права tariffs.manage).
 */
export function CoachCategoriesSection({ canManage }: { canManage: boolean }) {
  const m = useMessages().en;
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const categories = useQuery({
    queryKey: ['coach-categories', 'all'],
    queryFn: () => tariffsApi.coachCategories(true),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['coach-categories'] });
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const create = useMutation({
    mutationFn: () => tariffsApi.createCoachCategory({ name: name.trim() }),
    onSuccess: () => {
      refresh();
      setName('');
      toast.success(m.v2.categorySaved);
    },
    onError,
  });
  const toggle = useMutation({
    mutationFn: (c: { id: string; status: 'ACTIVE' | 'ARCHIVED' }) =>
      tariffsApi.updateCoachCategory(c.id, {
        status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
      }),
    onSuccess: refresh,
    onError,
  });
  return (
    <section className="surface space-y-3 p-5" aria-label={m.v2.coachCategories}>
      <div className="flex items-start gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <Medal className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">{m.v2.coachCategories}</h2>
          <p className="text-sm text-muted-foreground">{m.v2.coachCategoriesHint}</p>
        </div>
      </div>
      <ul className="flex flex-wrap gap-2">
        {(categories.data ?? []).map((c) => (
          <li
            key={c.id}
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-2.5 py-1 text-sm"
          >
            {c.name}
            {c.status === 'ARCHIVED' ? <StatusBadge label={m.common.archived} /> : null}
            {canManage ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(c)}
              >
                {c.status === 'ACTIVE' ? m.tariffs.archive : m.tariffs.restore}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="max-w-xs"
            aria-label={m.v2.categoryName}
            placeholder={m.v2.categoryName}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={!name.trim() || create.isPending}
            onClick={() => create.mutate()}
          >
            <Plus aria-hidden />
            {m.v2.addCategory}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
