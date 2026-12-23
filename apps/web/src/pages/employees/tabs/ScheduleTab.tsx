import { DateField } from '@/components/common/DateField';
import { weeklyScheduleError, type EmployeeDetailView, type WeeklySchedule } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { WeeklyScheduleEditor } from '@/components/branches/WeeklyScheduleEditor';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { TabError } from './shared';
import { UTC } from './constants';

const HOURS = /^\d{1,3}(\.\d{1,2})?$/;

function ScheduleDialog({
  employeeId,
  onOpenChange,
}: {
  employeeId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.schedule;
  const queryClient = useQueryClient();
  const [validFrom, setValidFrom] = useState(todayInAlmaty());
  const [pattern, setPattern] = useState<WeeklySchedule>([]);
  const [hours, setHours] = useState('');
  const [error, setError] = useState<string | null>(null);
  const patternError = pattern.length === 0 ? t.patternRequired : weeklyScheduleError(pattern);
  const hoursInvalid = hours !== '' && !HOURS.test(hours);
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.createSchedule(employeeId, {
        validFrom,
        weeklyPattern: pattern,
        plannedHoursPerMonth: hours || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(t.saved);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.add}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t.validFrom} required>
              <DateField clearable value={validFrom} onChange={setValidFrom} />
            </FormField>
            <FormField label={t.plannedHours} error={hoursInvalid ? t.hoursInvalid : undefined}>
              <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
            </FormField>
          </div>
          <WeeklyScheduleEditor value={pattern} onChange={setPattern} label={t.editorLabel} />
          {patternError ? <p className="text-xs text-destructive">{patternError}</p> : null}
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={Boolean(patternError) || hoursInvalid || !validFrom || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.care.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** График: версии плановых графиков (прежняя закрывается началом новой). Фактический учёт времени — позже. */
export function ScheduleTab({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.schedule;
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: ['employees', employee.id, 'schedules'],
    queryFn: () => employeesApi.schedules(employee.id),
  });
  if (list.isLoading) return <LoadingSkeleton variant="table" />;
  if (list.error) return <TabError error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data ?? [];
  const canManage = employee.abilities.manage && employee.status !== 'DISMISSED';
  return (
    <div className="space-y-3">
      <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">{t.note}</p>
      <PanelCard
        icon={CalendarClock}
        title={t.title}
        action={
          canManage ? (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus aria-hidden />
              {t.add}
            </Button>
          ) : null
        }
      >
        {items.length === 0 ? (
          <EmptyState title={t.empty} />
        ) : (
          <ul className="space-y-3">
            {items.map((s) => (
              <li key={s.id} className="rounded-xl border border-border/70 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {t.validFrom} {formatDate(s.validFrom, UTC)}
                    {s.validTo ? ` ${t.validTo} ${formatDate(s.validTo, UTC)}` : ''}
                  </span>
                  {!s.validTo ? <StatusBadge label={t.current} tone="success" /> : null}
                </div>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                  {s.weeklyPattern.map((d) => (
                    <li key={d.dayOfWeek} className="flex gap-2">
                      <span className="w-8 font-medium">{t.days[d.dayOfWeek]}</span>
                      <span className="tabular-nums">
                        {d.intervals.map((i) => `${i.from}–${i.to}`).join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
                {s.plannedHoursPerMonth ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t.plannedHours}: {s.plannedHoursPerMonth}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
      {open ? <ScheduleDialog employeeId={employee.id} onOpenChange={setOpen} /> : null}
    </div>
  );
}
