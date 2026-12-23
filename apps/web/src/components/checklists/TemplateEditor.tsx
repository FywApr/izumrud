import { zodResolver } from '@hookform/resolvers/zod';
import {
  CHECKLIST_ANSWER_TYPE_LABELS,
  CHECKLIST_ANSWER_TYPES,
  CHECKLIST_LIMITS,
  type ChecklistPurpose,
  type ChecklistVersionView,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  type Control,
  type FieldErrors,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { checklistsApi, type TemplateDetail } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys } from './checklist-utils';
import {
  createTemplateSchema,
  emptyItem,
  emptySection,
  formToDraft,
  moveIndex,
  versionToForm,
  type TemplateFormValues,
} from './template-schema';

interface SectionProps {
  index: number;
  count: number;
  control: Control<TemplateFormValues>;
  register: UseFormRegister<TemplateFormValues>;
  errors: FieldErrors<TemplateFormValues>;
  purpose: ChecklistPurpose;
  onMove: (to: number) => void;
  onRemove: () => void;
}

function SectionEditor({
  index,
  count,
  control,
  register,
  errors,
  purpose,
  onMove,
  onRemove,
}: SectionProps) {
  const t = useMessages().cl.editor;
  const items = useFieldArray({ control, name: `sections.${index}.items` });
  const sectionErrors = errors.sections?.[index];
  const n = index + 1;
  return (
    <section
      className="surface space-y-3 p-4"
      aria-label={`${t.section} ${n}`}
      data-testid="editor-section"
    >
      <div className="flex flex-wrap items-start gap-2">
        <FormField
          label={t.sectionTitle}
          required
          error={sectionErrors?.title}
          className="min-w-0 flex-1 basis-60"
        >
          <Input
            maxLength={255}
            aria-label={`${t.sectionTitle} ${n}`}
            {...register(`sections.${index}.title`)}
          />
        </FormField>
        <div className="flex gap-1 pt-6">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            disabled={moveIndex(index, -1, count) === null}
            onClick={() => onMove(index - 1)}
            aria-label={`${t.moveSectionUp} ${n}`}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            disabled={moveIndex(index, 1, count) === null}
            onClick={() => onMove(index + 1)}
            aria-label={`${t.moveSectionDown} ${n}`}
          >
            <ArrowDown aria-hidden />
          </Button>
          <ConfirmDialog
            destructive
            title={t.removeSectionTitle}
            description={t.removeSectionText}
            confirmLabel={t.remove}
            onConfirm={onRemove}
            trigger={
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-10 text-destructive"
                aria-label={`${t.removeSection} ${n}`}
              >
                <Trash2 aria-hidden />
              </Button>
            }
          />
        </div>
      </div>

      <ol className="space-y-3">
        {items.fields.map((field, ii) => (
          <ItemEditor
            key={field.id}
            sectionIndex={index}
            index={ii}
            count={items.fields.length}
            control={control}
            register={register}
            errors={errors}
            purpose={purpose}
            onMove={(to) => items.move(ii, to)}
            onRemove={() => items.remove(ii)}
          />
        ))}
      </ol>
      {sectionErrors?.items?.message ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {sectionErrors.items.message}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={items.fields.length >= CHECKLIST_LIMITS.itemsPerSection}
        onClick={() => items.append(emptyItem())}
      >
        <Plus aria-hidden />
        {t.addItem}
      </Button>
    </section>
  );
}

function ItemEditor({
  sectionIndex,
  index,
  count,
  control,
  register,
  errors,
  purpose,
  onMove,
  onRemove,
}: {
  sectionIndex: number;
  index: number;
  count: number;
  control: Control<TemplateFormValues>;
  register: UseFormRegister<TemplateFormValues>;
  errors: FieldErrors<TemplateFormValues>;
  purpose: ChecklistPurpose;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const t = useMessages().cl.editor;
  const base = `sections.${sectionIndex}.items.${index}` as const;
  const err = errors.sections?.[sectionIndex]?.items?.[index];
  const answerType = useWatch({ control, name: `${base}.answerType` });
  const label = `${sectionIndex + 1}.${index + 1}`;
  return (
    <li className="space-y-3 rounded-lg border bg-card p-3" data-testid="editor-item">
      <div className="flex flex-wrap items-start gap-2">
        <FormField
          label={t.itemTitle}
          required
          error={err?.title}
          className="min-w-0 flex-1 basis-60"
        >
          <Input
            maxLength={500}
            aria-label={`${t.itemTitle} ${label}`}
            {...register(`${base}.title`)}
          />
        </FormField>
        <div className="flex gap-1 pt-6">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            disabled={moveIndex(index, -1, count) === null}
            onClick={() => onMove(index - 1)}
            aria-label={`${t.moveItemUp} ${label}`}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10"
            disabled={moveIndex(index, 1, count) === null}
            onClick={() => onMove(index + 1)}
            aria-label={`${t.moveItemDown} ${label}`}
          >
            <ArrowDown aria-hidden />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-10 text-destructive"
            onClick={onRemove}
            aria-label={`${t.removeItem} ${label}`}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      <FormField label={t.itemDescription} error={err?.description}>
        <Textarea
          rows={2}
          maxLength={CHECKLIST_LIMITS.textLength}
          aria-label={`${t.itemDescription} ${label}`}
          {...register(`${base}.description`)}
        />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <FormField label={t.answerType}>
          <Controller
            control={control}
            name={`${base}.answerType`}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label={`${t.answerType} ${label}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHECKLIST_ANSWER_TYPES.map((a) => (
                    <SelectItem key={a} value={a}>
                      {CHECKLIST_ANSWER_TYPE_LABELS[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <Controller
          control={control}
          name={`${base}.required`}
          render={({ field }) => (
            <div className="flex h-9 items-center gap-2">
              <Checkbox
                id={`${base}-required`}
                checked={field.value}
                onCheckedChange={(v) => field.onChange(v === true)}
              />
              <Label htmlFor={`${base}-required`}>
                {t.required}
                <span className="sr-only"> {label}</span>
              </Label>
            </div>
          )}
        />
      </div>
      {answerType === 'SELECT' ? (
        <FormField label={t.options} required error={err?.optionsText} description={t.optionsHint}>
          <Textarea
            rows={4}
            aria-label={`${t.options} ${label}`}
            {...register(`${base}.optionsText`)}
          />
        </FormField>
      ) : null}
      {purpose === 'AUDIT' ? (
        <FormField label={t.weight} error={err?.weight} description={t.weightHint}>
          <Input
            inputMode="decimal"
            className="w-full sm:w-40"
            aria-label={`${t.weight} ${label}`}
            {...register(`${base}.weight`)}
          />
        </FormField>
      ) : null}
    </li>
  );
}

/**
 * Конструктор чек-листа (ТЗ 2.5.8): разделы, пункты, порядок кнопками «выше/ниже», обязательность и тип ответа.
 * Редактируется только черновик; опубликованная версия неизменяема на сервере (триггеры БД) и здесь не открывается.
 */
export function TemplateEditor({
  template,
  draft,
}: {
  template: TemplateDetail;
  draft: ChecklistVersionView;
}) {
  const m = useMessages();
  const t = m.cl.editor;
  const qc = useQueryClient();
  const schema = createTemplateSchema(m);
  const form = useForm<TemplateFormValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: versionToForm(draft),
  });
  const sections = useFieldArray({ control: form.control, name: 'sections' });
  const { errors, isDirty } = form.formState;

  // Предупреждение при закрытии вкладки с несохранёнными правками.
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const afterChange = async (detail: TemplateDetail) => {
    qc.setQueryData(checklistKeys.template(template.id), detail);
    await qc.invalidateQueries({ queryKey: checklistKeys.templates });
    if (detail.draft) form.reset(versionToForm(detail.draft));
  };

  const save = useMutation({
    mutationFn: (v: TemplateFormValues) => checklistsApi.saveDraft(template.id, formToDraft(v)),
    onSuccess: async (detail) => {
      await afterChange(detail);
      toast.success(t.saved);
    },
  });
  const publish = useMutation({
    mutationFn: async (v: TemplateFormValues) => {
      if (form.formState.isDirty) await checklistsApi.saveDraft(template.id, formToDraft(v));
      return checklistsApi.publish(template.id);
    },
    onSuccess: async (detail) => {
      qc.setQueryData(checklistKeys.template(template.id), detail);
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
      toast.success(t.published);
    },
  });
  const discard = useMutation({
    mutationFn: () => checklistsApi.discardDraft(template.id),
    onSuccess: async (detail) => {
      qc.setQueryData(checklistKeys.template(template.id), detail);
      await qc.invalidateQueries({ queryKey: checklistKeys.all });
      toast.success(t.discarded);
    },
  });
  const pending = save.isPending || publish.isPending || discard.isPending;
  const error = save.error ?? publish.error ?? discard.error;

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={form.handleSubmit((v) => save.mutate(v))}
      data-testid="template-editor"
    >
      <section className="surface space-y-3 p-4">
        <FormField label={t.title} required error={errors.title}>
          <Input maxLength={255} {...form.register('title')} />
        </FormField>
        <FormField label={t.description} error={errors.description}>
          <Textarea rows={2} maxLength={4000} {...form.register('description')} />
        </FormField>
      </section>

      {sections.fields.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t.noSections}
        </p>
      ) : null}
      {sections.fields.map((field, i) => (
        <SectionEditor
          key={field.id}
          index={i}
          count={sections.fields.length}
          control={form.control}
          register={form.register}
          errors={errors}
          purpose={template.purpose}
          onMove={(to) => sections.move(i, to)}
          onRemove={() => sections.remove(i)}
        />
      ))}
      {errors.sections?.message ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {errors.sections.message}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={sections.fields.length >= CHECKLIST_LIMITS.sections}
        onClick={() => sections.append(emptySection())}
        data-testid="editor-add-section"
      >
        <Plus aria-hidden />
        {t.addSection}
      </Button>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900"
        >
          {actionErrorMessage(error, t.error)}
        </p>
      ) : null}
      <div className="sticky bottom-0 z-10 flex flex-col gap-2 border-t bg-background/95 py-3 backdrop-blur sm:flex-row sm:flex-wrap sm:justify-end">
        <ConfirmDialog
          destructive
          title={t.discardTitle}
          description={t.discardText}
          confirmLabel={t.discard}
          onConfirm={async () => {
            try {
              await discard.mutateAsync();
            } catch {
              // ошибка показана над панелью действий
            }
          }}
          trigger={
            <Button type="button" variant="outline" disabled={pending} data-testid="editor-discard">
              {t.discard}
            </Button>
          }
        />
        <Button
          type="submit"
          variant="outline"
          disabled={pending || !isDirty}
          data-testid="editor-save"
        >
          {save.isPending ? t.saving : t.save}
        </Button>
        <ConfirmDialog
          title={t.publishTitle}
          description={t.publishText}
          confirmLabel={t.publish}
          onConfirm={async () => {
            const ok = await form.trigger();
            if (!ok) return;
            try {
              await publish.mutateAsync(form.getValues());
            } catch {
              // ошибка показана над панелью действий
            }
          }}
          trigger={
            <Button type="button" disabled={pending} data-testid="editor-publish">
              {publish.isPending ? t.publishing : t.publish}
            </Button>
          }
        />
      </div>
    </form>
  );
}
