import { FULFILLMENT_ITEM_KIND_LABELS, FULFILLMENT_ITEM_KINDS } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
  Controller,
  useFieldArray,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from 'react-hook-form';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useMessages } from '@/shared/i18n';
import { emptyItem, MAX_PACKAGE_ITEMS, type VersionFormValues } from '../version-schema';
import { fulfillmentKeys } from '../launch/launch-utils';

/** Позиции пакета в форме новой версии: вид, название, единица, количество, срок и ответственный. */
export function PackageItemsFields({
  control,
  register,
  errors,
}: {
  control: Control<VersionFormValues>;
  register: UseFormRegister<VersionFormValues>;
  errors: FieldErrors<VersionFormValues>;
}) {
  const t = useMessages().frl.items;
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });
  return (
    <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0" data-testid="package-items">
      <legend className="text-sm font-medium">{t.title}</legend>
      <p className="text-xs text-muted-foreground">{t.hint}</p>
      {fields.length === 0 ? <p className="text-sm text-muted-foreground">{t.empty}</p> : null}
      <ul className="space-y-3">
        {fields.map((f, i) => {
          const e = errors.items?.[i];
          return (
            <li
              key={f.id}
              className="space-y-3 rounded-lg border p-3"
              aria-label={t.rowLabel(i + 1)}
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">{t.rowLabel(i + 1)}</h4>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t.remove(`${i + 1}`)}
                  onClick={() => remove(i)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField label={t.kind} required>
                  <Controller
                    control={control}
                    name={`items.${i}.kind`}
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger aria-label={`${t.kind} ${i + 1}`} className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FULFILLMENT_ITEM_KINDS.map((k) => (
                            <SelectItem key={k} value={k}>
                              {FULFILLMENT_ITEM_KIND_LABELS[k]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </FormField>
                <FormField label={t.name} required error={e?.name}>
                  <Input autoComplete="off" maxLength={255} {...register(`items.${i}.name`)} />
                </FormField>
                <FormField label={t.unit} required error={e?.unit} description={t.unitHint}>
                  <Input autoComplete="off" maxLength={40} {...register(`items.${i}.unit`)} />
                </FormField>
                <FormField label={t.quantity} required error={e?.quantity}>
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    {...register(`items.${i}.quantity`)}
                  />
                </FormField>
                <FormField label={t.due} error={e?.dueOffsetDays} description={t.dueHint}>
                  <Input
                    inputMode="numeric"
                    autoComplete="off"
                    {...register(`items.${i}.dueOffsetDays`)}
                  />
                </FormField>
                <FormField
                  label={t.responsible}
                  error={e?.responsible}
                  description={t.responsibleHint}
                >
                  <Input
                    autoComplete="off"
                    maxLength={255}
                    {...register(`items.${i}.responsible`)}
                  />
                </FormField>
              </div>
            </li>
          );
        })}
      </ul>
      {errors.items?.message ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {errors.items.message}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={fields.length >= MAX_PACKAGE_ITEMS}
        onClick={() => append(emptyItem())}
        data-testid="package-item-add"
      >
        <Plus aria-hidden />
        {t.add}
      </Button>
    </fieldset>
  );
}

/** Позиции версии пакета (только чтение): версия неизменяема. */
export function PackageItemsList({ versionId }: { versionId: string }) {
  const t = useMessages().frl.items;
  const query = useQuery({
    queryKey: fulfillmentKeys.items(versionId),
    queryFn: () => franchiseLaunchApi.packageItems(versionId),
  });
  if (query.isLoading) return <LoadingSkeleton variant="card" />;
  if (query.error)
    return (
      <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
    );
  const items = query.data ?? [];
  return (
    <div className="space-y-1" data-testid="version-items">
      <h4 className="text-xs font-semibold text-muted-foreground">{t.title}</h4>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {items.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 px-2.5 py-1.5"
            >
              <span className="min-w-0 break-words">
                <span className="font-medium">{i.name}</span>{' '}
                <span className="text-xs text-muted-foreground">
                  · {FULFILLMENT_ITEM_KIND_LABELS[i.kind]}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {i.quantity} {i.unit}
                </span>
                {i.dueOffsetDays !== null ? ` · ${t.colDue}: ${i.dueOffsetDays}` : ''}
                {i.responsible ? ` · ${i.responsible}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
