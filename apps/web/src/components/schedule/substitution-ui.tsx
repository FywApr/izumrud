import {
  SUBSTITUTION_DISPLAY_LABELS,
  type SubstitutionConfirmation,
  type SubstitutionDisplayStatus,
  type SubstitutionView,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useState } from 'react';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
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
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { substitutionsApi } from '@/shared/api/substitutions-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const TONE: Record<SubstitutionDisplayStatus, StatusTone> = {
  PENDING: 'warning',
  HELD_AWAITING_CONFIRMATION: 'info',
  CONFIRMED: 'success',
  CANCELLED: 'neutral',
};

/** Четыре отображаемых статуса, включая вычисляемый «Проведена, ожидает подтверждения». */
export function SubstitutionStatusBadge({ status }: { status: SubstitutionDisplayStatus }) {
  return <StatusBadge label={SUBSTITUTION_DISPLAY_LABELS[status]} tone={TONE[status]} />;
}

export function ConfirmationCell({ value }: { value: SubstitutionConfirmation }) {
  const s = useMessages().subs;
  return (
    <span className="whitespace-nowrap">
      {value.confirmed ? s.yes : s.no}
      {value.confirmed && value.at ? (
        <span className="block text-xs text-muted-foreground">{formatDateTime(value.at)}</span>
      ) : null}
    </span>
  );
}

/**
 * Действия по замене. Доступность определяет сервер (`actions`): подтверждение замещающего — только
 * для самого замещающего, отмена — до подтверждения.
 */
export function SubstitutionActions({
  sub,
  onChanged,
  size = 'sm',
}: {
  sub: SubstitutionView;
  onChanged?: (s: SubstitutionView) => void;
  size?: 'sm' | 'xs';
}) {
  const s = useMessages().subs;
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const done = (r: SubstitutionView, message: string) => {
    toast.success(message);
    void qc.invalidateQueries({ queryKey: ['substitutions'] });
    void qc.invalidateQueries({ queryKey: ['schedule'] });
    onChanged?.(r);
  };
  const confirmSub = useMutation({
    mutationFn: () => substitutionsApi.confirmAsSubstitute(sub.id),
    onSuccess: (r) => done(r, s.confirmed),
    onError: (e) => toast.error(toApiError(e).message),
  });
  const confirmMeth = useMutation({
    mutationFn: () => substitutionsApi.confirmAsMethodist(sub.id),
    onSuccess: (r) => done(r, s.confirmed),
    onError: (e) => toast.error(toApiError(e).message),
  });
  const { confirmAsSubstitute, confirmAsMethodist, cancel } = sub.actions;
  if (!confirmAsSubstitute && !confirmAsMethodist && !cancel) return null;
  const busy = confirmSub.isPending || confirmMeth.isPending;
  return (
    <div className="flex flex-wrap gap-1.5">
      {confirmAsSubstitute ? (
        <Button
          size={size === 'xs' ? 'xs' : 'sm'}
          disabled={busy}
          onClick={() => confirmSub.mutate()}
          data-testid="sub-confirm-substitute"
        >
          {s.confirmSubstitute}
        </Button>
      ) : null}
      {confirmAsMethodist ? (
        <Button
          size={size === 'xs' ? 'xs' : 'sm'}
          disabled={busy}
          onClick={() => confirmMeth.mutate()}
          data-testid="sub-confirm-methodist"
        >
          {s.confirmMethodist}
        </Button>
      ) : null}
      {cancel ? (
        <Button
          size={size === 'xs' ? 'xs' : 'sm'}
          variant="outline"
          disabled={busy}
          onClick={() => setCancelOpen(true)}
          data-testid="sub-cancel"
        >
          {s.cancelAction}
        </Button>
      ) : null}
      <CancelSubstitutionDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        sub={sub}
        onDone={(r) => done(r, s.cancelled)}
      />
    </div>
  );
}

export function CancelSubstitutionDialog({
  open,
  onClose,
  sub,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  sub: SubstitutionView;
  onDone: (r: SubstitutionView) => void;
}) {
  const s = useMessages().subs;
  const common = useMessages().sch;
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => substitutionsApi.cancel(sub.id, reason.trim()),
    onSuccess: (r) => {
      setReason('');
      onDone(r);
      onClose();
    },
  });
  const error = save.error ? toApiError(save.error) : null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{s.cancelTitle}</DialogTitle>
          <DialogDescription>
            {sub.lessonTitle} · {sub.date} {sub.startTime}–{sub.endTime}. {s.cancelHint}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={`sub-cancel-reason-${sub.id}`}>{s.cancelReason}</Label>
          <Textarea
            id={`sub-cancel-reason-${sub.id}`}
            value={reason}
            required
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {common.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!reason.trim() || save.isPending}
            onClick={() => save.mutate()}
            data-testid="sub-cancel-submit"
          >
            {s.cancelSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
