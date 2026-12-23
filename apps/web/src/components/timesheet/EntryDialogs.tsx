import { zodResolver } from '@hookform/resolvers/zod';
import type { TimeEntryView } from '@izumrud/shared';
import { TIME_ENTRY_STATUS_LABELS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ControlledDateTimeField } from '@/components/common/ControlledDateMonth';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { SearchInput } from '@/components/common/SearchInput';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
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
import { branchesApi } from '@/shared/api/branches-api';
import { employeesApi } from '@/shared/api/employees-api';
import { timesheetApi } from '@/shared/api/timesheet-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { isoToLocalInput, localInputToIso, timesheetKeys } from './timesheet-utils';

const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

interface ManualValues {
  employeeId: string;
  branchId: string;
  startedAt: string;
  endedAt: string;
  reason: string;
}

/** Ручная запись времени: причина обязательна, время вводится в зоне Asia/Almaty. */
export function ManualEntryDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useMessages().tsh.manual;
  const tc = useMessages().common.dateField;
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const schema = z
    .object({
      employeeId: z.string().min(1, t.required),
      branchId: z.string().min(1, t.required),
      startedAt: z.string().regex(LOCAL_RE, t.required),
      endedAt: z.string().regex(LOCAL_RE, t.required),
      reason: z.string().trim().min(1, t.required).max(1000, t.reasonTooLong),
    })
    .refine(
      (v) => !LOCAL_RE.test(v.startedAt) || !LOCAL_RE.test(v.endedAt) || v.endedAt > v.startedAt,
      {
        path: ['endedAt'],
        message: t.endBeforeStart,
      },
    );
  const form = useForm<ManualValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { employeeId: '', branchId: '', startedAt: '', endedAt: '', reason: '' },
  });
  const { errors } = form.formState;
  const employees = useQuery({
    queryKey: ['timesheet', 'manual-employees', search],
    queryFn: () => employeesApi.list({ search: search || undefined, pageSize: 30 }),
  });
  const branches = useQuery({
    queryKey: ['timesheet', 'manual-branches'],
    queryFn: () => branchesApi.list({ status: 'ACTIVE', pageSize: 100 }),
    staleTime: 60_000,
  });
  const mutation = useMutation({
    mutationFn: (v: ManualValues) =>
      timesheetApi.createManual({
        employeeId: v.employeeId,
        branchId: v.branchId,
        startedAt: localInputToIso(v.startedAt),
        endedAt: localInputToIso(v.endedAt),
        reason: v.reason.trim(),
      }),
    onSuccess: async () => {
      toast.success(t.done);
      await qc.invalidateQueries({ queryKey: timesheetKeys.all });
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="manual-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t.employee}
            label={t.employee}
          />
          <FormField label={t.employee} required error={errors.employeeId}>
            <Controller
              control={form.control}
              name="employeeId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.employee}>
                    <SelectValue placeholder={t.employeePlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {(employees.data?.items ?? []).map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.branch} required error={errors.branchId}>
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.branch}>
                    <SelectValue placeholder={t.branchPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {(branches.data?.items ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t.start} required error={errors.startedAt}>
              <ControlledDateTimeField
                control={form.control}
                name="startedAt"
                timeLabel={`${t.start}: ${tc.time.toLowerCase()}`}
              />
            </FormField>
            <FormField label={t.end} required error={errors.endedAt}>
              <ControlledDateTimeField
                control={form.control}
                name="endedAt"
                timeLabel={`${t.end}: ${tc.time.toLowerCase()}`}
              />
            </FormField>
          </div>
          <FormField label={t.reason} required error={errors.reason}>
            <Textarea rows={3} maxLength={1000} {...form.register('reason')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.failed)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface CorrectionValues {
  startedAt: string;
  endedAt: string;
  reason: string;
}

/** Исправление записи: меняется приход и/или уход, причина обязательна; прежние значения остаются в истории. */
export function CorrectionDialog({
  entry,
  onOpenChange,
}: {
  entry: TimeEntryView;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().tsh.correct;
  const tc = useMessages().common.dateField;
  const qc = useQueryClient();
  const initial = {
    startedAt: isoToLocalInput(entry.startedAt),
    endedAt: isoToLocalInput(entry.endedAt),
  };
  const schema = z
    .object({
      startedAt: z.string().regex(LOCAL_RE, t.required),
      endedAt: z.string().refine((v) => v === '' || LOCAL_RE.test(v), t.required),
      reason: z.string().trim().min(1, t.required).max(1000, t.reasonTooLong),
    })
    .superRefine((v, ctx) => {
      if (v.startedAt === initial.startedAt && v.endedAt === initial.endedAt)
        ctx.addIssue({ code: 'custom', path: ['startedAt'], message: t.noChange });
      if (v.endedAt && LOCAL_RE.test(v.startedAt) && v.endedAt <= v.startedAt)
        ctx.addIssue({ code: 'custom', path: ['endedAt'], message: t.endBeforeStart });
    });
  const form = useForm<CorrectionValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { ...initial, reason: '' },
  });
  const { errors } = form.formState;
  const mutation = useMutation({
    mutationFn: (v: CorrectionValues) =>
      timesheetApi.correct(entry.id, {
        ...(v.startedAt !== initial.startedAt ? { startedAt: localInputToIso(v.startedAt) } : {}),
        ...(v.endedAt && v.endedAt !== initial.endedAt
          ? { endedAt: localInputToIso(v.endedAt) }
          : {}),
        reason: v.reason.trim(),
      }),
    onSuccess: async () => {
      toast.success(t.done);
      await qc.invalidateQueries({ queryKey: timesheetKeys.all });
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="correction-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>
              {entry.employee.fullName}. {t.text}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t.start} required error={errors.startedAt}>
              <ControlledDateTimeField
                control={form.control}
                name="startedAt"
                timeLabel={`${t.start}: ${tc.time.toLowerCase()}`}
              />
            </FormField>
            <FormField label={t.end} error={errors.endedAt}>
              <ControlledDateTimeField
                control={form.control}
                name="endedAt"
                timeLabel={`${t.end}: ${tc.time.toLowerCase()}`}
              />
            </FormField>
          </div>
          <FormField label={t.reason} required error={errors.reason}>
            <Textarea rows={3} maxLength={1000} {...form.register('reason')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.failed)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** История исправлений записи (неизменяемый журнал: было, стало, причина, автор). */
export function HistoryDialog({
  entryId,
  onOpenChange,
}: {
  entryId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().tsh.history;
  const query = useQuery({
    queryKey: timesheetKeys.entry(entryId),
    queryFn: () => timesheetApi.get(entryId),
  });
  const e = query.data;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>
            {e ? `${e.employee.fullName} · ${TIME_ENTRY_STATUS_LABELS[e.status]}` : ''}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            …
          </p>
        ) : query.isError || !e ? (
          <ErrorState
            title={t.loadError}
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <div className="space-y-3">
            {e.createdReason ? (
              <p className="text-sm">
                <span className="font-medium">{t.created}: </span>
                {e.createdReason}
              </p>
            ) : null}
            {e.corrections.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.empty}</p>
            ) : (
              <ol className="space-y-3" data-testid="corrections">
                {e.corrections.map((c) => (
                  <li key={c.id} className="space-y-1 rounded-lg border p-3 text-sm">
                    <p className="text-xs text-muted-foreground">
                      #{c.seq} · {formatDateTime(c.createdAt)} · {t.author}: {c.author.fullName}
                    </p>
                    <p>
                      {t.was}: {formatDateTime(c.prevStartedAt)} — {formatDateTime(c.prevEndedAt)}
                    </p>
                    <p>
                      {t.became}: {formatDateTime(c.newStartedAt)} — {formatDateTime(c.newEndedAt)}
                    </p>
                    <p className="break-words">{c.reason}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
