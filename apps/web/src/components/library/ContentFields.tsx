import { FileInput } from '@/components/common/FileInput';
import { Controller, useWatch, type UseFormReturn } from 'react-hook-form';
import { FormField } from '@/components/common/FormField';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useMessages } from '@/shared/i18n';
import type { ContentValues } from './content-schema';

/** Выбор содержимого версии: файл либо https-ссылка (взаимоисключающие). */
export function ContentFields({
  form,
  idPrefix,
}: {
  form: UseFormReturn<ContentValues>;
  idPrefix: string;
}) {
  const t = useMessages().lib.content;
  const { control, register, formState } = form;
  const errors = formState.errors;
  const mode = useWatch({ control, name: 'mode' });
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t.legend}</legend>
      <Controller
        control={control}
        name="mode"
        render={({ field }) => (
          <RadioGroup
            value={field.value}
            onValueChange={field.onChange}
            className="flex flex-wrap gap-4"
            aria-label={t.legend}
          >
            {(['file', 'link'] as const).map((v) => (
              <div key={v} className="flex items-center gap-2">
                <RadioGroupItem value={v} id={`${idPrefix}-${v}`} />
                <Label htmlFor={`${idPrefix}-${v}`}>{v === 'file' ? t.file : t.link}</Label>
              </div>
            ))}
          </RadioGroup>
        )}
      />
      {mode === 'file' ? (
        <FormField
          label={t.fileLabel}
          required
          error={errors.file?.message}
          description={t.fileHint}
        >
          <FileInput
            accept="application/pdf,image/jpeg,image/png,image/webp,video/mp4"
            onChange={(e) =>
              form.setValue('file', e.target.files?.[0] ?? null, {
                shouldValidate: form.formState.isSubmitted,
              })
            }
          />
        </FormField>
      ) : (
        <FormField label={t.linkLabel} required error={errors.externalUrl} description={t.linkHint}>
          <Input
            type="url"
            inputMode="url"
            maxLength={1000}
            placeholder="https://"
            {...register('externalUrl')}
          />
        </FormField>
      )}
      <FormField label={t.changeNote} error={errors.changeNote}>
        <Input maxLength={1000} {...register('changeNote')} />
      </FormField>
    </fieldset>
  );
}
