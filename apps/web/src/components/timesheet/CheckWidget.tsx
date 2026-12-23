import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogIn, LogOut } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { timesheetApi, type MyEntries } from '@/shared/api/timesheet-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { timesheetKeys } from './timesheet-utils';

/**
 * Отметка прихода и ухода для собственного сотрудника. Филиалы берутся из действующих назначений
 * (`my.branches`): один — используется неявно, несколько — выбор, ни одного — отметка недоступна.
 */
export function CheckWidget({ my }: { my: MyEntries }) {
  const t = useMessages().tsh.mine;
  const qc = useQueryClient();
  const [picked, setPicked] = useState('');
  const branches = my.branches;
  const branchId =
    branches.length === 1 ? branches[0]!.id : branches.some((b) => b.id === picked) ? picked : '';
  const refresh = () => qc.invalidateQueries({ queryKey: timesheetKeys.all });
  const checkIn = useMutation({
    mutationFn: () => timesheetApi.checkIn(branchId || undefined),
    onSuccess: async () => {
      toast.success(t.checkedIn);
      await refresh();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.failed)),
  });
  const checkOut = useMutation({
    mutationFn: () => timesheetApi.checkOut(),
    onSuccess: async () => {
      toast.success(t.checkedOut);
      await refresh();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.failed)),
  });
  const open = my.open;
  return (
    <section
      className="surface space-y-3 p-4"
      aria-labelledby="ts-widget"
      data-testid="check-widget"
    >
      <h2 id="ts-widget" className="text-base font-semibold">
        {t.widgetTitle}
      </h2>
      <p className="text-sm" aria-live="polite" data-testid="check-state">
        {open ? t.openSince(formatDateTime(open.startedAt)) : t.noOpen}
        {open ? ` · ${open.employee.fullName}` : ''}
      </p>
      {branches.length > 1 && !open ? (
        <FormField label={t.branch} description={t.branchHint}>
          <Select value={branchId} onValueChange={setPicked}>
            <SelectTrigger className="w-full sm:w-80" aria-label={t.branch}>
              <SelectValue placeholder={t.branchPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      ) : null}
      {branches.length === 0 && !open ? (
        <div role="status" data-testid="no-assignment">
          <EmptyState title={t.noAssignmentTitle} description={t.noAssignmentText} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {open ? (
          <Button
            type="button"
            onClick={() => checkOut.mutate()}
            disabled={checkOut.isPending}
            data-testid="check-out"
          >
            <LogOut aria-hidden />
            {t.checkOut}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={() => checkIn.mutate()}
            disabled={checkIn.isPending || branches.length === 0 || !branchId}
            data-testid="check-in"
          >
            <LogIn aria-hidden />
            {t.checkIn}
          </Button>
        )}
      </div>
    </section>
  );
}
