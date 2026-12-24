import {
  CHILD_ARCHIVABLE_STATUSES,
  CHILD_STATUS_LABELS,
  type ChildDetail,
  type ChildStatus,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
import { childrenApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';

function useChildUpdate(childId: string) {
  const queryClient = useQueryClient();
  return (child: ChildDetail) => {
    queryClient.setQueryData(['children', childId], child);
    void queryClient.invalidateQueries({ queryKey: ['children'] });
  };
}

/** Ручная смена статуса только по допустимым переходам, с обязательной причиной (ТЗ 2.1.9). */
export function StatusChangeDialog({ child }: { child: ChildDetail }) {
  const m = useMessages().cp.detail;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ChildStatus | ''>('');
  const [reason, setReason] = useState('');
  const apply = useChildUpdate(child.id);
  const mutation = useMutation({
    mutationFn: () => childrenApi.changeStatus(child.id, status as ChildStatus, reason.trim()),
    onSuccess: (updated) => {
      apply(updated);
      toast.success(m.statusDialog.success);
      setOpen(false);
      setReason('');
      setStatus('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{m.actions.changeStatus}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.statusDialog.title}</DialogTitle>
          <DialogDescription>{CHILD_STATUS_LABELS[child.status]}</DialogDescription>
        </DialogHeader>
        {child.allowedStatusTransitions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.statusDialog.noTransitions}</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{m.statusDialog.newStatus}</Label>
              <Select value={status} onValueChange={(value) => setStatus(value as ChildStatus)}>
                <SelectTrigger className="w-full" aria-label={m.statusDialog.newStatus}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {child.allowedStatusTransitions.map((value) => (
                    <SelectItem key={value} value={value}>
                      {CHILD_STATUS_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="status-reason">{m.statusDialog.reason}</Label>
              <Textarea
                id="status-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Отмена
          </Button>
          {child.allowedStatusTransitions.length > 0 ? (
            <Button
              disabled={!status || !reason.trim() || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              Сохранить
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Архивация/восстановление: подтверждение опасной операции с причиной. */
export function ArchiveDialog({
  child,
  open: controlledOpen,
  onOpenChange,
}: {
  child: ChildDetail;
  /** Управляемый режим: диалог открывается снаружи (пункт меню «⋯»), собственной кнопки нет. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const m = useMessages().cp.detail;
  const isArchived = child.status === 'ARCHIVED';
  const [innerOpen, setInnerOpen] = useState(false);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : innerOpen;
  const setOpen = (v: boolean) => (controlled ? onOpenChange?.(v) : setInnerOpen(v));
  const [reason, setReason] = useState('');
  const apply = useChildUpdate(child.id);
  const allowed = isArchived || CHILD_ARCHIVABLE_STATUSES.includes(child.status);
  const mutation = useMutation({
    mutationFn: () =>
      isArchived
        ? childrenApi.restore(child.id, reason.trim())
        : childrenApi.archive(child.id, reason.trim()),
    onSuccess: (updated) => {
      apply(updated);
      toast.success(isArchived ? m.archiveDialog.restored : m.archiveDialog.success);
      setOpen(false);
      setReason('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {controlled ? null : (
        <DialogTrigger asChild>
          <Button
            variant={isArchived ? 'outline' : 'ghost'}
            className={
              isArchived
                ? undefined
                : 'text-destructive hover:bg-destructive/10 hover:text-destructive'
            }
          >
            {isArchived ? m.actions.restore : m.actions.archive}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isArchived ? m.archiveDialog.restoreTitle : m.archiveDialog.title}
          </DialogTitle>
          <DialogDescription>
            {isArchived ? m.archiveDialog.restoreText : m.archiveDialog.text}
          </DialogDescription>
        </DialogHeader>
        {allowed ? (
          <div className="space-y-1.5">
            <Label htmlFor="archive-reason">{m.archiveDialog.reason}</Label>
            <Textarea
              id="archive-reason"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{m.archiveDialog.notAllowed}</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Отмена
          </Button>
          {allowed ? (
            <Button
              variant={isArchived ? 'default' : 'destructive'}
              disabled={!reason.trim() || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {isArchived ? m.actions.restore : m.actions.archive}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
