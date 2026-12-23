import { Plus, Trash2 } from 'lucide-react';
import {
  Controller,
  useFieldArray,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from 'react-hook-form';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMessages } from '@/shared/i18n';
import { emptyQuestion, type EditorValues } from './course-schema';

function Options({
  q,
  control,
  register,
  errors,
}: {
  q: number;
  control: Control<EditorValues>;
  register: UseFormRegister<EditorValues>;
  errors: FieldErrors<EditorValues>;
}) {
  const t = useMessages().acad.editor;
  const { fields, append, remove } = useFieldArray({
    control,
    name: `test.questions.${q}.options`,
  });
  const qErr = errors.test?.questions?.[q]?.options;
  const rootMsg = qErr as { message?: string; root?: { message?: string } } | undefined;
  const groupError = rootMsg?.message ?? rootMsg?.root?.message;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t.options}</legend>
      {fields.map((f, o) => (
        <div key={f.id} className="flex items-start gap-2">
          <Controller
            control={control}
            name={`test.questions.${q}.options.${o}.isCorrect`}
            render={({ field }) => (
              <Checkbox
                className="mt-2.5"
                checked={field.value}
                onCheckedChange={(c) => field.onChange(c === true)}
                aria-label={t.optionCorrect(q + 1, o + 1)}
              />
            )}
          />
          <div className="min-w-0 flex-1">
            <Input
              maxLength={500}
              aria-label={t.optionText(q + 1, o + 1)}
              aria-invalid={errors.test?.questions?.[q]?.options?.[o]?.text ? true : undefined}
              {...register(`test.questions.${q}.options.${o}.text`)}
            />
            {errors.test?.questions?.[q]?.options?.[o]?.text?.message ? (
              <p className="mt-1 text-xs text-destructive">
                {errors.test.questions[q]!.options![o]!.text!.message}
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={fields.length <= 2}
            onClick={() => remove(o)}
            aria-label={t.removeOption(q + 1, o + 1)}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      {groupError ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {groupError}
        </p>
      ) : null}
      {fields.length < 10 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => append({ text: '', isCorrect: false })}
        >
          <Plus aria-hidden />
          {t.addOption}
        </Button>
      ) : null}
    </fieldset>
  );
}

/** Конструктор теста: вопросы с одним или несколькими верными ответами, порог задаёт администратор. */
export function TestEditor({
  control,
  register,
  errors,
}: {
  control: Control<EditorValues>;
  register: UseFormRegister<EditorValues>;
  errors: FieldErrors<EditorValues>;
}) {
  const t = useMessages().acad.editor;
  const { fields, append, remove } = useFieldArray({ control, name: 'test.questions' });
  const te = errors.test;
  return (
    <div className="space-y-4">
      <FormField label={t.testName} required error={te?.title}>
        <Input maxLength={255} {...register('test.title')} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t.passing} error={te?.passingPercent} description={t.passingHint}>
          <Input inputMode="numeric" maxLength={3} {...register('test.passingPercent')} />
        </FormField>
        <FormField label={t.attempts} error={te?.maxAttempts} description={t.attemptsHint}>
          <Input inputMode="numeric" maxLength={3} {...register('test.maxAttempts')} />
        </FormField>
      </div>
      <h3 className="text-sm font-semibold">{t.questions}</h3>
      {te?.questions && 'message' in te.questions && te.questions.message ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {te.questions.message}
        </p>
      ) : null}
      <ol className="space-y-4">
        {fields.map((f, q) => (
          <li key={f.id} className="space-y-3 rounded-lg border p-3" data-testid="test-question">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-3">
                <FormField
                  label={`${t.questionText} ${q + 1}`}
                  required
                  error={te?.questions?.[q]?.text}
                >
                  <Input maxLength={1000} {...register(`test.questions.${q}.text`)} />
                </FormField>
                <FormField label={`${t.questionKind} ${q + 1}`}>
                  <Controller
                    control={control}
                    name={`test.questions.${q}.kind`}
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger
                          className="w-full sm:w-72"
                          aria-label={`${t.questionKind} ${q + 1}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SINGLE">{t.kindSingle}</SelectItem>
                          <SelectItem value="MULTI">{t.kindMulti}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </FormField>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => remove(q)}
                aria-label={t.removeQuestion(q + 1)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
            <Options q={q} control={control} register={register} errors={errors} />
          </li>
        ))}
      </ol>
      {fields.length < 100 ? (
        <Button type="button" variant="outline" size="sm" onClick={() => append(emptyQuestion())}>
          <Plus aria-hidden />
          {t.addQuestion}
        </Button>
      ) : null}
    </div>
  );
}
