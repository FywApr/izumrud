import { zodResolver } from '@hookform/resolvers/zod';
import type { AcademyCourseDetailView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormField } from '@/components/common/FormField';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { academyApi } from '@/shared/api/academy-api';
import { useMessages } from '@/shared/i18n';
import { academyKeys } from './academy-utils';
import {
  courseToValues,
  editorSchema,
  emptyTest,
  valuesToInput,
  type EditorValues,
} from './course-schema';
import { MaterialPicker } from './MaterialPicker';
import { TestEditor } from './TestEditor';

/** Редактор черновика курса: материалы библиотеки по порядку и необязательный тест. Публикация — после сохранения. */
export function CourseEditor({ course }: { course: AcademyCourseDetailView }) {
  const all = useMessages().acad;
  const t = all.course;
  const e = all.editor;
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const schema = useMemo(() => editorSchema(e, t), [e, t]);
  const form = useForm<EditorValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: courseToValues(course),
  });
  const { control, register, formState } = form;
  const { errors, isDirty } = formState;
  const materials = useFieldArray({ control, name: 'materials' });
  const hasTest = useWatch({ control, name: 'hasTest' });
  const watchedMaterials = useWatch({ control, name: 'materials' });

  const save = useMutation({
    mutationFn: (v: EditorValues) => academyApi.updateCourse(course.id, valuesToInput(v)),
    onSuccess: async (saved) => {
      toast.success(t.saved);
      qc.setQueryData(academyKeys.course(course.id), saved);
      form.reset(courseToValues(saved));
      await qc.invalidateQueries({ queryKey: academyKeys.courses });
    },
    onError: (err) => toast.error(actionErrorMessage(err, t.saveFailed)),
  });
  const publish = useMutation({
    mutationFn: () => academyApi.publishCourse(course.id),
    onSuccess: async (saved) => {
      toast.success(t.published);
      qc.setQueryData(academyKeys.course(course.id), saved);
      await qc.invalidateQueries({ queryKey: academyKeys.courses });
    },
    onError: (err) => toast.error(actionErrorMessage(err, t.publishFailed)),
  });

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={form.handleSubmit((v) => save.mutate(v))}
      data-testid="course-editor"
    >
      <p className="text-sm text-muted-foreground">{t.draftNote}</p>
      <div className="surface space-y-4 p-4">
        <FormField label={t.name} required error={errors.title}>
          <Input maxLength={255} {...register('title')} />
        </FormField>
        <FormField label={t.description} error={errors.description}>
          <Textarea rows={3} maxLength={2000} {...register('description')} />
        </FormField>
      </div>

      <section className="surface space-y-3 p-4" aria-labelledby="course-materials">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="course-materials" className="text-base font-semibold">
            {t.materials}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => setPicking(true)}
            disabled={materials.fields.length >= 100}
          >
            <Plus aria-hidden />
            {t.addMaterial}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t.materialsHint}</p>
        {errors.materials?.message ? (
          <p role="alert" className="text-xs font-medium text-destructive">
            {errors.materials.message}
          </p>
        ) : null}
        {materials.fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.materialsEmpty}</p>
        ) : (
          <ol className="divide-y rounded-lg border" data-testid="course-materials">
            {materials.fields.map((f, i) => {
              const cur = watchedMaterials?.[i] ?? f;
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-2 p-3">
                  <span className="w-6 text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
                  <span className="min-w-0 flex-1 font-medium break-words">{cur.title}</span>
                  {cur.version ? (
                    <span className="text-xs text-muted-foreground">{t.version(cur.version)}</span>
                  ) : null}
                  {cur.archived ? <StatusBadge label={t.archivedMaterial} tone="warning" /> : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={i === 0}
                    onClick={() => materials.move(i, i - 1)}
                    aria-label={t.moveUp(cur.title)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={i === materials.fields.length - 1}
                    onClick={() => materials.move(i, i + 1)}
                    aria-label={t.moveDown(cur.title)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => materials.remove(i)}
                    aria-label={t.remove(cur.title)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="surface space-y-3 p-4" aria-labelledby="course-test">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="course-test" className="text-base font-semibold">
            {e.testTitle}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => {
              if (hasTest) form.setValue('hasTest', false, { shouldDirty: true });
              else {
                form.setValue('hasTest', true, { shouldDirty: true });
                if (!form.getValues('test.questions').length)
                  form.setValue('test', emptyTest(), { shouldDirty: true });
              }
            }}
          >
            {hasTest ? e.removeTest : e.addTest}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{e.testHint}</p>
        {hasTest ? <TestEditor control={control} register={register} errors={errors} /> : null}
      </section>

      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(save.error, t.saveFailed)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={save.isPending || !isDirty} data-testid="course-save">
          {save.isPending ? t.saving : t.save}
        </Button>
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              variant="outline"
              disabled={isDirty || save.isPending || publish.isPending}
              data-testid="course-publish"
            >
              {t.publish}
            </Button>
          }
          title={t.publishTitle}
          description={t.publishText}
          onConfirm={() => publish.mutateAsync().catch(() => undefined)}
        />
        {isDirty ? (
          <span className="text-xs text-muted-foreground">{t.publishSaveFirst}</span>
        ) : null}
      </div>
      {picking ? (
        <MaterialPicker
          chosen={materials.fields.map((f) => f.materialId)}
          onAdd={(m) => materials.append(m)}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </form>
  );
}
