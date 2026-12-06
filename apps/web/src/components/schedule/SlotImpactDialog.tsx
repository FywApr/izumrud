import { WEEKDAY_SHORT } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Link } from 'react-router';
import { minutesToTime } from '@/components/enrollments/schedule';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toApiError } from '@/shared/api/errors';
import { groupsRegistryApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';

interface SlotImpactDialogProps {
  groupId: string;
  slotId: string | null;
  onClose: () => void;
  onConfirm: (slotId: string) => void;
  confirming: boolean;
}

/**
 * Удаление дня занятий (или изменение времени = архивация дня + новый день): сначала проверка
 * влияния на услуги детей (Замечания 30.11.2026, раздел 2; Q-CF-14). Если день выбран в услугах —
 * показываются дети, услуги и дни со ссылками на изменение условий; архивация остаётся
 * заблокированной, услуги автоматически не меняются. Если затронутых услуг нет — подтверждение.
 */
export function SlotImpactDialog({
  groupId,
  slotId,
  onClose,
  onConfirm,
  confirming,
}: SlotImpactDialogProps) {
  const sch = useMessages().sch;
  const cf = useMessages().en.cf;
  const impact = useQuery({
    queryKey: ['groups', 'impact', groupId, slotId],
    queryFn: () => groupsRegistryApi.slotImpact(groupId, slotId as string),
    enabled: slotId !== null,
    // Влияние должно быть актуальным в момент подтверждения.
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const data = impact.data;
  const blocked = data ? data.blocked || data.total > 0 : true;
  return (
    <Dialog open={slotId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {data && data.total === 0 && !data.blocked ? cf.impactConfirmTitle : cf.impactTitle}
          </DialogTitle>
          <DialogDescription>{sch.group.templateHint}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3" aria-live="polite">
          {impact.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {cf.impactChecking}
            </p>
          ) : impact.isError ? (
            <p className="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert">
              {cf.impactLoadError}: {toApiError(impact.error).message}
              <Button variant="outline" size="sm" onClick={() => void impact.refetch()}>
                {cf.retry}
              </Button>
            </p>
          ) : data && blocked ? (
            <div className="space-y-3 text-sm" data-testid="slot-impact">
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-amber-900">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  <span className="block font-semibold">{cf.impactFirst}</span>
                  {cf.impactExplain}
                </span>
              </p>
              <p className="font-medium" data-testid="slot-impact-total">
                {cf.impactLead(data.total)}
              </p>
              <ul className="space-y-2">
                {data.services.map((s) => (
                  <li
                    key={s.serviceId}
                    className="min-w-0 space-y-1 rounded-xl border border-border/70 p-3"
                    data-testid="slot-impact-service"
                  >
                    <p className="font-medium break-words">
                      <Link
                        to={`/children/${s.child.id}?tab=services`}
                        className="text-primary hover:underline"
                      >
                        {s.child.fullName}
                      </Link>
                    </p>
                    <p className="text-muted-foreground break-words">
                      {s.tariffName} · {cf.impactStatus[s.serviceStatus] ?? s.serviceStatus} ·{' '}
                      {cf.impactStarted(formatDate(s.startDate, { timeZone: 'UTC' }))}
                    </p>
                    <p className="tabular-nums">
                      <span className="text-muted-foreground">{cf.impactDays}: </span>
                      {s.days
                        .map(
                          (d) =>
                            `${WEEKDAY_SHORT[d.dayOfWeek]} ${minutesToTime(d.childStartMinute ?? d.startMinute)}–${minutesToTime(d.childEndMinute ?? d.endMinute)}`,
                        )
                        .join(', ')}
                    </p>
                    <Button asChild variant="outline" size="sm">
                      <Link
                        to={`/services/${s.serviceId}`}
                        aria-label={`${cf.impactChangeConditions}: ${s.child.fullName}`}
                      >
                        {cf.impactChangeConditions}
                      </Link>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : data ? (
            <p className="text-sm" data-testid="slot-impact-free">
              {sch.group.impactFree(data.futureLessons)}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {sch.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!data || blocked || confirming}
            onClick={() => slotId && onConfirm(slotId)}
          >
            {cf.impactConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
