import { DateField } from '@/components/common/DateField';
import type { ChildDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Info, ShieldOff } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { MedicalIndicator } from '@/components/children-parents/MedicalIndicator';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { medicalApi, type MedicalStatusView } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { PanelCard } from './ChildSidePanel';

function useApply(childId: string) {
  const queryClient = useQueryClient();
  return (view: MedicalStatusView) => {
    queryClient.setQueryData(['children', childId, 'medical'], view);
    void queryClient.invalidateQueries({ queryKey: ['children', childId] });
    void queryClient.invalidateQueries({ queryKey: ['children', 'list'] });
  };
}

function SuspendDialog({
  childId,
  open,
  onOpenChange,
}: {
  childId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().care;
  const apply = useApply(childId);
  const [startsOn, setStartsOn] = useState(todayInAlmaty());
  const [endsOn, setEndsOn] = useState('');
  const [reason, setReason] = useState('');
  const mutation = useMutation({
    mutationFn: () =>
      medicalApi.suspend(childId, {
        startsOn,
        ...(endsOn ? { endsOn } : {}),
        reason: reason.trim(),
      }),
    onSuccess: (view) => {
      apply(view);
      toast.success(m.medical.suspended);
      onOpenChange(false);
      setReason('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.medical.suspend}</DialogTitle>
        </DialogHeader>
        <p className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {m.medical.warning}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="susp-from">{m.medical.startsOn}</Label>
            <DateField
              invalidValue="raw"
              clearable
              id="susp-from"
              value={startsOn}
              onChange={setStartsOn}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="susp-to">{m.medical.endsOn}</Label>
            <DateField
              invalidValue="raw"
              clearable
              id="susp-to"
              value={endsOn}
              onChange={setEndsOn}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="susp-reason">{m.common.reason}</Label>
            <Textarea
              id="susp-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!startsOn || !reason.trim() || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.medical.suspend}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Медицинский допуск (ТЗ 2.1.28): статус и срок (виден и тренеру), отстранения, события
 * уведомлений родителю. Ничего не блокирует — только предупреждает.
 */
export function MedicalPanel({ child }: { child: ChildDetail }) {
  const m = useMessages().care;
  const apply = useApply(child.id);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const status = useQuery({
    queryKey: ['children', child.id, 'medical'],
    queryFn: () => medicalApi.status(child.id),
  });
  const lift = useMutation({
    mutationFn: (id: string) => medicalApi.lift(child.id, id, 'Снято уполномоченным сотрудником'),
    onSuccess: (view) => {
      apply(view);
      toast.success(m.medical.liftedOk);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const view = status.data;
  return (
    <PanelCard
      icon={HeartPulse}
      title={m.medical.title}
      action={
        view?.abilities.manage ? (
          <Button size="sm" variant="outline" onClick={() => setSuspendOpen(true)}>
            <ShieldOff aria-hidden />
            {m.medical.suspend}
          </Button>
        ) : null
      }
    >
      <div className="space-y-3" data-testid="medical-panel">
        <MedicalIndicator medical={view?.summary ?? child.medical} className="[&_span]:text-sm" />
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {m.medical.warning}
        </p>
        {view && view.suspensions.length > 0 ? (
          <div>
            <p className="mb-1 text-sm font-medium">{m.medical.suspensions}</p>
            <ul className="space-y-1.5">
              {view.suspensions.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm"
                >
                  <span>
                    {formatDate(s.startsOn, { timeZone: 'UTC' })} —{' '}
                    {s.endsOn ? formatDate(s.endsOn, { timeZone: 'UTC' }) : '…'}
                    <span className="block text-xs text-muted-foreground">
                      {s.reason ?? m.medical.reasonHidden}
                      {s.liftedAt ? ` · ${m.medical.lifted} ${formatDateTime(s.liftedAt)}` : ''}
                    </span>
                  </span>
                  {!s.liftedAt && view.abilities.manage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={lift.isPending}
                      onClick={() => lift.mutate(s.id)}
                    >
                      {m.medical.lift}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {view?.abilities.readDetails ? (
          <div>
            <p className="mb-1 text-sm font-medium">{m.medical.parentEvents}</p>
            {view.parentNotifications.length === 0 ? (
              <p className="text-xs text-muted-foreground">{m.medical.noParentEvents}</p>
            ) : (
              <ul className="space-y-1">
                {view.parentNotifications.slice(0, 5).map((n) => (
                  <li key={n.id} className="text-xs">
                    <span className="font-medium">{n.title}</span> · {n.parent?.fullName ?? '—'} ·{' '}
                    {formatDateTime(n.createdAt)}
                    {n.delivery === 'PENDING_CHANNEL' ? (
                      <StatusBadge
                        className="ml-1"
                        tone="neutral"
                        label={m.medical.pendingChannel}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>
      <SuspendDialog childId={child.id} open={suspendOpen} onOpenChange={setSuspendOpen} />
    </PanelCard>
  );
}
