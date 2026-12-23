import { zodResolver } from '@hookform/resolvers/zod';
import { FINDING_STATUSES, type FindingStatus } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys } from './checklist-utils';

interface Values {
  status: FindingStatus;
  comment: string;
}

/** Смена статуса исправления нарушения (OPEN/FIXED/ACCEPTED); доступна только с audits.manage, сервер проверяет сам. */
export function FindingStatusDialog({
  finding,
  onOpenChange,
}: {
  finding: { id: string; status: FindingStatus; description: string };
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().cl.findings;
  const qc = useQueryClient();
  const schema = z.object({
    status: z.enum(FINDING_STATUSES),
    comment: z.string().trim().max(2000, t.commentTooLong),
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: { status: finding.status, comment: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.setFindingStatus(finding.id, v.status, v.comment.trim() || undefined),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
      toast.success(t.statusSaved);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t.statusTitle}</DialogTitle>
            <DialogDescription className="line-clamp-3 break-words">
              {finding.description}
            </DialogDescription>
          </DialogHeader>
          <FormField label={t.statusLabel} required>
            <Controller
              control={form.control}
              name="status"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.statusLabel}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FINDING_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {t.status[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.statusComment} error={form.formState.errors.comment}>
            <Textarea rows={3} maxLength={2000} {...form.register('comment')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.saveError)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.saving : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
