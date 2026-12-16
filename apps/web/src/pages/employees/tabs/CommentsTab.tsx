import type { EmployeeDetailView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { TabError } from './shared';

/** Журнал комментариев: только добавление (редактирование и удаление не предусмотрены). */
export function CommentsTab({ employee }: { employee: EmployeeDetailView }) {
  const t = useMessages().emp.comments;
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const list = useQuery({
    queryKey: ['employees', employee.id, 'comments'],
    queryFn: () => employeesApi.comments(employee.id),
  });
  const add = useMutation({
    mutationFn: () => employeesApi.addComment(employee.id, text.trim()),
    onSuccess: () => {
      setText('');
      toast.success(t.added);
      void queryClient.invalidateQueries({ queryKey: ['employees', employee.id, 'comments'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  if (list.error && toApiError(list.error).status === 403)
    return <EmptyState icon={Lock} title={t.title} description={t.noAccess} />;
  return (
    <PanelCard icon={MessageSquare} title={t.title}>
      {employee.abilities.manage ? (
        <form
          className="mb-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate();
          }}
        >
          <FormField label={t.label}>
            <Textarea
              rows={3}
              maxLength={4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </FormField>
          <Button type="submit" size="sm" disabled={!text.trim() || add.isPending}>
            {t.submit}
          </Button>
        </form>
      ) : null}
      <p className="mb-3 text-xs text-muted-foreground">{t.note}</p>
      {list.isLoading ? (
        <LoadingSkeleton variant="table" rows={2} />
      ) : list.error ? (
        <TabError error={list.error} onRetry={() => void list.refetch()} />
      ) : (list.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="space-y-2">
          {(list.data ?? []).map((c) => (
            <li key={c.id} className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
              <p className="break-words whitespace-pre-wrap">{c.text}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {c.author?.name ?? '—'} · {formatDateTime(c.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}
