import type { EmployeeDetailView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

/** Увольнение с подтверждением: назначения и график закрываются датой, карточка сохраняется. */
export function DismissDialog({
  employee,
  onOpenChange,
}: {
  employee: EmployeeDetailView;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().emp.dismiss;
  const cancel = useMessages().common.cancel;
  const queryClient = useQueryClient();
  const [date, setDate] = useState(todayInAlmaty());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const invalid = date < employee.hiredOn.slice(0, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(date);
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.dismiss(employee.id, { dismissedOn: date, reason: reason.trim() || undefined }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(m.done);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{m.description}</DialogDescription>
          <p
            role="note"
            className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"
            data-testid="dismiss-account-warning"
          >
            {m.accountWarning}
          </p>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label={m.date} required>
            <Input
              type="date"
              min={employee.hiredOn.slice(0, 10)}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </FormField>
          <FormField label={m.reason}>
            <Textarea
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={invalid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
