import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  type LaunchStageAction,
  type LaunchStageDetailView,
  type LaunchStageView,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { ActionError } from './LaunchBits';
import { useStageCandidates } from './use-stage-candidates';
import { DATE_RE, launchKeys } from './launch-utils';

const NONE = '__none__';

function useRefreshLaunch(organizationId: string) {
  const qc = useQueryClient();
  return (stage?: LaunchStageDetailView) => {
    if (stage) qc.setQueryData(launchKeys.stage(stage.id), stage);
    void qc.invalidateQueries({ queryKey: launchKeys.path(organizationId) });
    void qc.invalidateQueries({ queryKey: launchKeys.all });
  };
}

/** Переход этапа: только действия, которые вернул сервер (`actions`). Для возврата в работу комментарий обязателен. */
export function TransitionDialog({
  organizationId,
  stage,
  action,
  onOpenChange,
}: {
  organizationId: string;
  stage: LaunchStageView;
  action: LaunchStageAction;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().frl;
  const refresh = useRefreshLaunch(organizationId);
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () =>
      z.object({
        comment:
          action === 'return'
            ? z.string().trim().min(1, t.transition.commentRequired).max(2000)
            : z.string().trim().max(2000),
      }),
    [action, t.transition.commentRequired],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { comment: '' } });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.transition(stage.id, action, v.comment || undefined),
    onSuccess: (saved) => {
      toast.success(t.transition.done);
      refresh(saved);
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.actions[action]}</DialogTitle>
          <DialogDescription>{t.transition.description(stage.name)}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField
            label={t.transition.comment}
            required={action === 'return'}
            error={form.formState.errors.comment}
          >
            <Textarea rows={3} maxLength={2000} {...form.register('comment')} />
          </FormField>
          <ActionError
            error={error}
            fallback={t.transition.failed}
            organizationId={organizationId}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="transition-confirm">
              {mutation.isPending ? t.common.saving : t.transition.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ответственный и плановая дата этапа; признак обязательности — только головной офис. */
export function StageEditDialog({
  organizationId,
  stage,
  onOpenChange,
}: {
  organizationId: string;
  stage: LaunchStageView;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().frl;
  const { canNetwork } = useAuth();
  const isHq = canNetwork(PERMISSIONS.FRANCHISE_LAUNCH_APPROVE);
  const refresh = useRefreshLaunch(organizationId);
  const candidates = useStageCandidates(organizationId, true);
  const [error, setError] = useState<unknown>(null);
  const schema = useMemo(
    () =>
      z.object({
        responsibleUserId: z.string(),
        plannedDate: z
          .string()
          .trim()
          .refine((v) => v === '' || DATE_RE.test(v), t.edit.dateInvalid),
        mandatory: z.boolean(),
      }),
    [t.edit.dateInvalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      responsibleUserId: stage.responsibleUserId ?? NONE,
      plannedDate: stage.plannedDate ?? '',
      mandatory: stage.mandatory,
    },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.updateStage(stage.id, {
        responsibleUserId: v.responsibleUserId === NONE ? null : v.responsibleUserId,
        plannedDate: v.plannedDate || null,
        ...(isHq && v.mandatory !== stage.mandatory ? { mandatory: v.mandatory } : {}),
      }),
    onSuccess: (saved) => {
      toast.success(t.edit.saved);
      refresh(saved);
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  const list = candidates.data ?? [];
  // Ответственный, которого нет в списке кандидатов, остаётся выбранным по имени из этапа.
  const missing =
    stage.responsibleUserId && !list.some((c) => c.userId === stage.responsibleUserId);
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.edit.title}</DialogTitle>
          <DialogDescription>{t.transition.description(stage.name)}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.edit.responsible}>
            <Controller
              control={form.control}
              name="responsibleUserId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.edit.responsible} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t.edit.responsibleNone}</SelectItem>
                    {missing ? (
                      <SelectItem value={stage.responsibleUserId as string}>
                        {stage.responsibleName ?? stage.responsibleUserId}
                      </SelectItem>
                    ) : null}
                    {list.map((c) => (
                      <SelectItem key={c.userId} value={c.userId}>
                        {c.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {candidates.error ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t.edit.candidatesError}
            </p>
          ) : null}
          <FormField label={t.edit.planned} error={form.formState.errors.plannedDate}>
            <ControlledDateField control={form.control} name="plannedDate" />
          </FormField>
          {isHq ? (
            <div className="flex items-start gap-2">
              <Controller
                control={form.control}
                name="mandatory"
                render={({ field }) => (
                  <Checkbox
                    id="stage-mandatory"
                    checked={field.value}
                    disabled={stage.code === 'LAUNCH'}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                )}
              />
              <div className="space-y-0.5">
                <Label htmlFor="stage-mandatory">{t.edit.mandatory}</Label>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t.edit.mandatoryHint}</p>
          )}
          <ActionError error={error} fallback={t.edit.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="stage-edit-submit">
              {mutation.isPending ? t.common.saving : t.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Задача этапа: создаётся в общем механизме «Задачи» на уровне организации; срок и исполнитель обязательны. */
export function StageTaskDialog({
  organizationId,
  stage,
  onOpenChange,
}: {
  organizationId: string;
  stage: LaunchStageView;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().frl;
  const m = t.task;
  const refresh = useRefreshLaunch(organizationId);
  const qc = useQueryClient();
  const candidates = useStageCandidates(organizationId, true);
  const [error, setError] = useState<unknown>(null);
  const today = todayInAlmaty();
  const schema = useMemo(
    () =>
      z.object({
        title: z.string().trim().min(1, m.required).max(255),
        description: z.string().trim().max(4000),
        assigneeId: z.string().min(1, m.required),
        dueDate: z.string().regex(DATE_RE, m.dueInvalid),
      }),
    [m.required, m.dueInvalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { title: '', description: '', assigneeId: '', dueDate: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      franchiseLaunchApi.createTask(stage.id, {
        title: v.title,
        ...(v.description ? { description: v.description } : {}),
        assigneeId: v.assigneeId,
        dueDate: v.dueDate,
      }),
    onSuccess: () => {
      toast.success(m.created);
      void qc.invalidateQueries({ queryKey: launchKeys.stage(stage.id) });
      void qc.invalidateQueries({ queryKey: ['tasks'] });
      refresh();
      onOpenChange(false);
    },
    onError: (e) => setError(e),
  });
  const errors = form.formState.errors;
  const list = candidates.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.title}</DialogTitle>
          <DialogDescription>{m.description(stage.name)}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={m.name} required error={errors.title}>
            <Input autoComplete="off" maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={m.details} error={errors.description}>
            <Textarea rows={3} maxLength={4000} {...form.register('description')} />
          </FormField>
          <FormField label={m.assignee} required error={errors.assigneeId}>
            <Controller
              control={form.control}
              name="assigneeId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={m.assignee} className="w-full">
                    <SelectValue placeholder={m.assigneePlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {list.map((c) => (
                      <SelectItem key={c.userId} value={c.userId}>
                        {c.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {candidates.error ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {m.candidatesError}
            </p>
          ) : candidates.data && list.length === 0 ? (
            <p role="status" className="text-xs text-muted-foreground">
              {m.candidatesEmpty}
            </p>
          ) : null}
          <FormField label={m.due} required error={errors.dueDate}>
            <ControlledDateField control={form.control} name="dueDate" min={today} />
          </FormField>
          <ActionError error={error} fallback={m.failed} organizationId={organizationId} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || Boolean(candidates.error)}
              data-testid="stage-task-submit"
            >
              {mutation.isPending ? m.creating : m.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
