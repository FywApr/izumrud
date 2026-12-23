import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import { PARENT_RELATION_LABELS, type ChildCommentView, type ChildDetail } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IdCard, MessageSquareText, NotebookText } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ChildStatusBadge } from '@/components/children-parents/ChildStatusBadge';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { childrenApi, type UpdateChildInput } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages, type Messages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { birthDateField, nameField } from '../child-form-schema';
import { PanelCard } from './ChildSidePanel';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm sm:col-span-2">{children}</dd>
    </div>
  );
}

function editSchema(m: Messages) {
  return z.object({
    lastName: nameField(m, true),
    firstName: nameField(m, true),
    middleName: nameField(m, false),
    birthDate: birthDateField(m),
    notes: z.string().max(2000),
    iin: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d{12}$/.test(v), m.cp.validation.iin),
    clearIin: z.boolean(),
  });
}
type EditForm = z.infer<ReturnType<typeof editSchema>>;

/** Форма изменения данных ребёнка (ChildEditForm). */
export function ChildEditDialog({
  child,
  open,
  onOpenChange,
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages();
  const g = m.cp.detail.general;
  const c = m.cp.create;
  const queryClient = useQueryClient();
  const schema = useMemo(() => editSchema(m), [m]);
  const form = useForm<EditForm>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    values: {
      lastName: child.lastName,
      firstName: child.firstName,
      middleName: child.middleName ?? '',
      birthDate: child.birthDate,
      notes: child.notes ?? '',
      iin: '',
      clearIin: false,
    },
  });
  const { register, handleSubmit, formState, setValue, control } = form;
  const clearIin = useWatch({ control, name: 'clearIin' });
  const mutation = useMutation({
    mutationFn: (values: EditForm) => {
      const input: UpdateChildInput = {};
      const dirty = formState.dirtyFields;
      if (dirty.lastName) input.lastName = values.lastName;
      if (dirty.firstName) input.firstName = values.firstName;
      if (dirty.middleName) input.middleName = values.middleName || null;
      if (dirty.birthDate) input.birthDate = values.birthDate;
      if (dirty.notes) input.notes = values.notes || null;
      if (values.iin) input.iin = values.iin;
      if (values.clearIin) input.clearIin = true;
      return childrenApi.update(child.id, input);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['children', child.id], updated);
      void queryClient.invalidateQueries({ queryKey: ['children'] });
      toast.success(g.saved);
      onOpenChange(false);
    },
    onError: (error) => {
      const apiError = toApiError(error);
      for (const issue of apiError.details ?? [])
        form.setError(issue.field as keyof EditForm, { message: issue.messages.join('. ') });
      toast.error(apiError.message);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{g.editTitle}</DialogTitle>
        </DialogHeader>
        <form
          id="child-edit-form"
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
        >
          <FormField label={c.lastName} error={formState.errors.lastName} required>
            <Input {...register('lastName')} />
          </FormField>
          <FormField label={c.firstName} error={formState.errors.firstName} required>
            <Input {...register('firstName')} />
          </FormField>
          <FormField label={c.middleName} error={formState.errors.middleName}>
            <Input {...register('middleName')} />
          </FormField>
          <FormField label={c.birthDate} error={formState.errors.birthDate} required>
            <ControlledDateField control={control} name="birthDate" max={todayInAlmaty()} />
          </FormField>
          {child.abilities.viewIin ? (
            <>
              <FormField
                label={g.iinChange}
                error={formState.errors.iin}
                description={g.iinChangeHint}
              >
                <Input
                  inputMode="numeric"
                  maxLength={12}
                  autoComplete="off"
                  disabled={clearIin}
                  {...register('iin')}
                />
              </FormField>
              {child.hasIin ? (
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <Checkbox
                    checked={clearIin}
                    onCheckedChange={(v) =>
                      setValue('clearIin', v === true, { shouldDirty: true, shouldValidate: true })
                    }
                  />
                  {g.clearIin}
                </label>
              ) : null}
            </>
          ) : null}
          <FormField label={c.notes} error={formState.errors.notes} className="sm:col-span-2">
            <Textarea rows={3} {...register('notes')} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {c.cancel}
          </Button>
          <Button
            type="submit"
            form="child-edit-form"
            disabled={!formState.isValid || !formState.isDirty || mutation.isPending}
          >
            {m.cp.detail.comments.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Вкладка «Общие данные»: персональные данные + доп. сведения и последний комментарий (как нижние блоки макета ТЗ). */
export function ChildGeneralTab({
  child,
  onOpenTab,
}: {
  child: ChildDetail;
  onOpenTab?: (tab: string) => void;
}) {
  const m = useMessages();
  const g = m.cp.detail.general;
  const comments = useQuery<ChildCommentView[], ApiError>({
    queryKey: ['children', child.id, 'comments'],
    queryFn: () => childrenApi.comments(child.id),
  });
  const latest = comments.data?.[0];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <PanelCard icon={IdCard} title={g.personal}>
        <dl className="divide-y divide-border/60">
          <Row label={g.fullName}>{child.fullName}</Row>
          <Row label={m.cp.detail.summary.code}>
            <span className="font-mono">{child.code}</span>
          </Row>
          <Row label={g.birthDate}>
            {formatDate(child.birthDate, { timeZone: 'UTC' })} · {m.cp.detail.years(child.age)}
          </Row>
          <Row label={m.cp.create.status}>
            <ChildStatusBadge status={child.status} />
          </Row>
          <Row label={g.organization}>{child.organization.name}</Row>
          <Row label={m.cp.detail.summary.branches}>
            {child.branches.map((b) => b.name).join(', ')}
          </Row>
          <Row label={m.cp.detail.tabs.parents}>
            {child.parents.length
              ? child.parents
                  .map(
                    (p) =>
                      `${p.fullName} (${PARENT_RELATION_LABELS[p.relationshipType].toLowerCase()})`,
                  )
                  .join(', ')
              : '—'}
          </Row>
          <Row label={g.created}>{formatDateTime(child.createdAt)}</Row>
          <Row label={g.updated}>{formatDateTime(child.updatedAt)}</Row>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">{g.contactsViaParents}</p>
      </PanelCard>
      <div className="space-y-4">
        <PanelCard icon={NotebookText} title={m.cp.detail.extra.notes}>
          <p className="text-sm whitespace-pre-wrap text-foreground/85">
            {child.notes ?? (
              <span className="text-muted-foreground">{m.cp.detail.extra.noNotes}</span>
            )}
          </p>
        </PanelCard>
        <PanelCard
          icon={MessageSquareText}
          title={m.cp.detail.tabs.comments}
          action={
            onOpenTab ? (
              <Button
                variant="link"
                size="sm"
                className="px-0"
                onClick={() => onOpenTab('comments')}
              >
                {m.cp.detail.allComments}
              </Button>
            ) : null
          }
        >
          {latest ? (
            <div className="text-sm">
              <p className="line-clamp-3 whitespace-pre-wrap text-foreground/85">{latest.text}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {latest.author?.fullName ?? '—'} · {formatDateTime(latest.createdAt)}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {comments.isLoading ? m.common.loading : m.cp.detail.comments.empty}
            </p>
          )}
        </PanelCard>
      </div>
    </div>
  );
}
