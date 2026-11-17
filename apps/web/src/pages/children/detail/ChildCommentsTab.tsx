import type { ChildCommentView, ChildDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

/** Комментарии: создание, просмотр, редактирование своих (ТЗ 2.1.2). */
export function ChildCommentsTab({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.detail.comments;
  const queryClient = useQueryClient();
  const key = ['children', child.id, 'comments'];
  const comments = useQuery<ChildCommentView[], ApiError>({
    queryKey: key,
    queryFn: () => childrenApi.comments(child.id),
  });
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const canWrite = child.abilities.update;

  const add = useMutation({
    mutationFn: () => childrenApi.addComment(child.id, text.trim()),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      setText('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const edit = useMutation({
    mutationFn: () => childrenApi.editComment(child.id, editingId ?? '', editText.trim()),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      setEditingId(null);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <div className="space-y-4">
      {canWrite ? (
        <div className="space-y-2 rounded-xl border bg-card p-4">
          <Textarea
            rows={3}
            maxLength={4000}
            placeholder={m.placeholder}
            aria-label={m.placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex justify-end">
            <Button size="sm" disabled={!text.trim() || add.isPending} onClick={() => add.mutate()}>
              {m.add}
            </Button>
          </div>
        </div>
      ) : null}
      {comments.isLoading ? (
        <LoadingSkeleton />
      ) : comments.error ? (
        <ErrorState requestId={comments.error.requestId} onRetry={() => void comments.refetch()} />
      ) : !comments.data?.length ? (
        <EmptyState icon={MessageSquare} title={m.empty} />
      ) : (
        <ul className="space-y-3">
          {comments.data.map((comment) => (
            <li key={comment.id} className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {comment.author?.fullName ?? '—'}
                </span>
                <span className="tabular-nums">
                  {formatDateTime(comment.createdAt)}
                  {comment.edited ? ` · ${m.edited} ${formatDateTime(comment.updatedAt)}` : ''}
                </span>
              </div>
              {editingId === comment.id ? (
                <div className="mt-2 space-y-2">
                  <Textarea
                    rows={3}
                    maxLength={4000}
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    aria-label={m.edit}
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                      Отмена
                    </Button>
                    <Button
                      size="sm"
                      disabled={!editText.trim() || edit.isPending}
                      onClick={() => edit.mutate()}
                    >
                      {m.save}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-2 text-sm whitespace-pre-wrap">{comment.text}</p>
                  {comment.canEdit ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="mt-1"
                      onClick={() => {
                        setEditingId(comment.id);
                        setEditText(comment.text);
                      }}
                    >
                      {m.edit}
                    </Button>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
