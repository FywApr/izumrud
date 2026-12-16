import {
  CRM_ACTION_KINDS,
  type CrmActionKind,
  type CrmActionResult,
  type CrmStatusView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift, MessageSquare, Phone, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi, newRequestKey } from '@/shared/api/integrations-api';
import { useMessages } from '@/shared/i18n';
import { crmErrorMessage, EVENT_TONE } from './crm-ui';

const ICONS: Record<CrmActionKind, LucideIcon> = {
  CALL: Phone,
  MESSAGE: MessageSquare,
  CONGRATULATE: Gift,
};

const COMMENT_MAX = 1000;
const NO_PARENT = '__none__';

export interface CrmActionParent {
  id: string;
  fullName: string;
}

interface CrmActionButtonsProps {
  childId: string;
  /** Родители ребёнка — адресат действия (необязательно; сервер проверяет связь). */
  parents?: CrmActionParent[];
  /** Связанная задача ребёнка (например, из «Моей базы»). */
  taskId?: string;
  /** Филиал контекста (из закреплённых за ребёнком). */
  branchId?: string;
  disabled?: boolean;
  size?: 'sm' | 'default';
  className?: string;
  /** Какие действия показать (по умолчанию все: позвонить, написать, поздравить). */
  kinds?: readonly CrmActionKind[];
  /**
   * Организация ребёнка: по ней берётся статус CRM (общий кэш с индикатором). Если CRM не подключена,
   * кнопки остаются доступными, но подсказывают, что действие будет только записано в журнал.
   */
  organizationId?: string;
  /** Показывать подсказку «CRM не подключена» текстом под кнопками (в компактных строках — только всплывающая). */
  showHint?: boolean;
  onCompleted?: (result: CrmActionResult) => void;
}

/**
 * «Позвонить / Написать / Поздравить» через CRM (ТЗ 2.4.2, 2.4.5):
 * POST /children/:id/crm/{call|message|congratulate}. Собственной телефонии нет — действие
 * передаётся в CRM; итоговый статус и сообщение показываются ровно так, как их вернул сервер.
 */
export function CrmActionButtons({
  childId,
  parents = [],
  taskId,
  branchId,
  disabled,
  size = 'sm',
  className,
  kinds = CRM_ACTION_KINDS,
  organizationId,
  showHint = true,
  onCompleted,
}: CrmActionButtonsProps) {
  const m = useMessages().crm.actions;
  const [kind, setKind] = useState<CrmActionKind | null>(null);
  const hintId = useId();
  const status = useQuery<CrmStatusView, ApiError>({
    queryKey: crmQueryKeys.status(organizationId ?? ''),
    queryFn: () => integrationsApi.status(organizationId!),
    enabled: Boolean(organizationId),
    staleTime: 30_000,
  });
  const notConnected = Boolean(status.data && status.data.status !== 'CONNECTED');
  return (
    <>
      <div role="group" aria-label={m.groupLabel} className={cn('flex flex-wrap gap-2', className)}>
        {kinds.map((k) => {
          const Icon = ICONS[k];
          return (
            <Button
              key={k}
              type="button"
              variant="outline"
              size={size}
              disabled={disabled}
              title={notConnected ? m.notConnectedHint : undefined}
              aria-describedby={notConnected ? hintId : undefined}
              data-crm-not-connected={notConnected || undefined}
              onClick={() => setKind(k)}
            >
              <Icon aria-hidden />
              {m.kinds[k]}
            </Button>
          );
        })}
      </div>
      {notConnected ? (
        <p
          id={hintId}
          className={showHint ? 'text-xs text-amber-800' : 'sr-only'}
          data-testid="crm-actions-not-connected"
        >
          {m.notConnectedHint}
        </p>
      ) : null}
      {kind ? (
        <CrmActionDialog
          // Новый ключ идемпотентности на каждое открытие окна.
          key={kind}
          kind={kind}
          childId={childId}
          parents={parents}
          taskId={taskId}
          branchId={branchId}
          onClose={() => setKind(null)}
          onCompleted={onCompleted}
        />
      ) : null}
    </>
  );
}

function CrmActionDialog({
  kind,
  childId,
  parents,
  taskId,
  branchId,
  onClose,
  onCompleted,
}: {
  kind: CrmActionKind;
  childId: string;
  parents: CrmActionParent[];
  taskId?: string;
  branchId?: string;
  onClose: () => void;
  onCompleted?: (result: CrmActionResult) => void;
}) {
  const messages = useMessages();
  const m = messages.crm.actions;
  const ids = useId();
  const queryClient = useQueryClient();
  // Ключ живёт, пока открыто окно: повтор после сетевой ошибки не создаст дубль в CRM.
  const [requestKey] = useState(newRequestKey);
  const [parentId, setParentId] = useState(NO_PARENT);
  const [comment, setComment] = useState('');
  const commentTooLong = comment.trim().length > COMMENT_MAX;

  const mutation = useMutation<CrmActionResult, ApiError>({
    mutationFn: () =>
      integrationsApi.childAction(childId, kind, {
        requestKey,
        parentId: parentId === NO_PARENT ? undefined : parentId,
        taskId,
        branchId,
        comment: comment.trim() || undefined,
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: crmQueryKeys.childEvents(childId) });
      void queryClient.invalidateQueries({
        queryKey: crmQueryKeys.status(result.event.organizationId),
      });
      onCompleted?.(result);
    },
  });
  const result = mutation.data;
  const title = m.dialogTitle.replace('{action}', m.kinds[kind]);

  return (
    <Dialog open onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{messages.crm.child.note}</DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-2" role="status" data-testid="crm-action-result">
            <p className="text-sm font-medium">{m.result}</p>
            <StatusBadge label={result.event.statusLabel} tone={EVENT_TONE[result.event.status]} />
            <p className="text-sm">{result.message}</p>
            {result.duplicate ? (
              <p className="text-xs text-muted-foreground">{m.duplicate}</p>
            ) : null}
          </div>
        ) : (
          <form
            id={`${ids}-form`}
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!commentTooLong) mutation.mutate();
            }}
          >
            {parents.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${ids}-parent`}>{m.parent}</Label>
                <Select value={parentId} onValueChange={setParentId}>
                  <SelectTrigger id={`${ids}-parent`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PARENT}>{m.parentAny}</SelectItem>
                    {parents.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor={`${ids}-comment`}>{m.comment}</Label>
              <Textarea
                id={`${ids}-comment`}
                value={comment}
                placeholder={m.commentPlaceholder}
                aria-invalid={commentTooLong || undefined}
                aria-describedby={commentTooLong ? `${ids}-comment-error` : undefined}
                onChange={(e) => setComment(e.target.value)}
                rows={3}
              />
              {commentTooLong ? (
                <p id={`${ids}-comment-error`} className="text-sm text-destructive">
                  {m.commentTooLong}
                </p>
              ) : null}
            </div>
            {mutation.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {crmErrorMessage(mutation.error, messages)}
              </p>
            ) : null}
          </form>
        )}
        <DialogFooter>
          {result ? (
            <Button type="button" onClick={onClose}>
              {m.close}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={mutation.isPending}
              >
                {messages.common.cancel}
              </Button>
              <Button
                type="submit"
                form={`${ids}-form`}
                disabled={mutation.isPending || commentTooLong}
              >
                {mutation.isPending ? m.submitting : m.submit}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
