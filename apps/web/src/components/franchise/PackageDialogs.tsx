import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  ROYALTY_MODEL_LABELS,
  ROYALTY_MODELS,
  type FranchisePackageView,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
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
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { PackageItemsFields, PackageItemsList } from './fulfillment/PackageItems';
import { ReassignVersionsDialog } from './ReassignVersionsDialog';
import { FeatureChips, RoyaltySummary } from './FranchiseBits';
import { franchiseKeys, useFeatureCatalog, usePackageVersions } from './franchise-queries';
import { actionErrorMessage } from './franchise-utils';
import {
  createVersionSchema,
  emptyVersionValues,
  needsFixed,
  needsPercent,
  toVersionInput,
  type VersionFormValues,
} from './version-schema';

/** Создание пакета (код неизменяем, версии добавляются отдельно). */
export function PackageCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().fr;
  const t = m.pkg;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        code: z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9_-]{1,59}$/, t.codeInvalid),
        name: z.string().trim().min(1, m.common.required).max(255),
        description: z.string().trim().max(2000),
      }),
    [m.common.required, t.codeInvalid],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { code: '', name: '', description: '' },
  });
  const create = useMutation({
    mutationFn: (v: Values) =>
      franchiseApi.createPackage({
        code: v.code,
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
      }),
    onSuccess: () => {
      toast.success(t.created);
      void qc.invalidateQueries({ queryKey: franchiseKeys.packages });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.createTitle}</DialogTitle>
          <DialogDescription>{t.versionsImmutable}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            create.mutate(v);
          })}
        >
          <FormField label={t.code} required error={errors.code} description={t.codeHint}>
            <Input autoComplete="off" {...form.register('code')} />
          </FormField>
          <FormField label={t.name} required error={errors.name}>
            <Input autoComplete="off" {...form.register('name')} />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={3} {...form.register('description')} />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={create.isPending}
            >
              {m.common.close}
            </Button>
            <Button type="submit" disabled={create.isPending} data-testid="package-create-submit">
              {create.isPending ? m.common.saving : m.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Форма новой неизменяемой версии: функции из каталога сервера и параметры роялти (ставок по умолчанию нет). */
function VersionForm({
  pkg,
  onDone,
  onCancel,
}: {
  pkg: FranchisePackageView;
  onDone: () => void;
  onCancel: () => void;
}) {
  const m = useMessages();
  const t = m.fr.pkg;
  const qc = useQueryClient();
  const catalog = useFeatureCatalog();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => createVersionSchema(m), [m]);
  const form = useForm<VersionFormValues>({
    resolver: zodResolver(schema),
    defaultValues: emptyVersionValues(),
  });
  const model = useWatch({ control: form.control, name: 'royaltyModel' });
  const errors = form.formState.errors;
  const create = useMutation({
    mutationFn: (v: VersionFormValues) => franchiseApi.createVersion(pkg.id, toVersionInput(v)),
    onSuccess: () => {
      toast.success(t.versionCreated);
      void qc.invalidateQueries({ queryKey: franchiseKeys.versions(pkg.id) });
      void qc.invalidateQueries({ queryKey: franchiseKeys.packages });
      onDone();
    },
    onError: (e) => setError(actionErrorMessage(e, m.fr.common.saveFailed)),
  });
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        create.mutate(v);
      })}
    >
      <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
        <legend className="text-sm font-medium">{t.features}</legend>
        <p className="text-xs text-muted-foreground">{t.featuresHint}</p>
        {catalog.isLoading ? (
          <LoadingSkeleton variant="card" />
        ) : catalog.error ? (
          <ErrorState
            error={catalog.error}
            title={t.featuresLoadError}
            onRetry={() => void catalog.refetch()}
          />
        ) : (
          <Controller
            control={form.control}
            name="features"
            render={({ field }) => (
              <div className="grid gap-2 sm:grid-cols-2">
                {(catalog.data ?? []).map((f) => {
                  const checked = field.value.includes(f.code);
                  return (
                    <div key={f.code} className="flex items-start gap-2 rounded-md border p-2.5">
                      <Checkbox
                        id={`feature-${f.code}`}
                        checked={checked}
                        onCheckedChange={(v) =>
                          field.onChange(
                            v === true
                              ? [...field.value, f.code]
                              : field.value.filter((c) => c !== f.code),
                          )
                        }
                      />
                      <Label htmlFor={`feature-${f.code}`} className="leading-snug">
                        {f.label}
                      </Label>
                    </div>
                  );
                })}
              </div>
            )}
          />
        )}
      </fieldset>

      <PackageItemsFields control={form.control} register={form.register} errors={errors} />

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={t.royaltyModel}
          required
          description={t.royaltyModelHint}
          className="sm:col-span-2"
        >
          <Controller
            control={form.control}
            name="royaltyModel"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(v) => {
                  field.onChange(v);
                  form.clearErrors(['fixedAmount', 'percent']);
                }}
              >
                <SelectTrigger aria-label={t.royaltyModel} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROYALTY_MODELS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {ROYALTY_MODEL_LABELS[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        {needsFixed(model) ? (
          <FormField label={t.fixedAmount} required error={errors.fixedAmount}>
            <Input inputMode="decimal" autoComplete="off" {...form.register('fixedAmount')} />
          </FormField>
        ) : null}
        {needsPercent(model) ? (
          <FormField label={t.percent} required error={errors.percent}>
            <Input inputMode="decimal" autoComplete="off" {...form.register('percent')} />
          </FormField>
        ) : null}
        <FormField label={t.royaltyStart} error={errors.royaltyStartDate}>
          <ControlledDateField control={form.control} name="royaltyStartDate" />
        </FormField>
        <FormField label={t.paymentTerm} error={errors.paymentTermDays}>
          <Input inputMode="numeric" autoComplete="off" {...form.register('paymentTermDays')} />
        </FormField>
        <FormField label={t.comment} error={errors.comment} className="sm:col-span-2">
          <Textarea rows={2} {...form.register('comment')} />
        </FormField>
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={create.isPending}>
          {m.fr.common.close}
        </Button>
        <Button type="submit" disabled={create.isPending} data-testid="version-submit">
          {create.isPending ? m.fr.common.saving : m.fr.common.save}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Версии пакета (только чтение) и создание новой версии. */
export function VersionsDialog({
  pkg,
  onOpenChange,
}: {
  pkg: FranchisePackageView;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().fr;
  const t = m.pkg;
  const fg = useMessages().fg;
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const versions = usePackageVersions(pkg.id);
  const canCreate = can(PERMISSIONS.FRANCHISE_PACKAGES_MANAGE) && pkg.status === 'ACTIVE';
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {creating ? `${t.newVersionTitle}: ${pkg.name}` : t.versionsTitle(pkg.name)}
          </DialogTitle>
          <DialogDescription>
            {pkg.status === 'ARCHIVED' ? t.archivedNote : t.versionsImmutable}
          </DialogDescription>
        </DialogHeader>
        {creating ? (
          <VersionForm
            pkg={pkg}
            onDone={() => setCreating(false)}
            onCancel={() => setCreating(false)}
          />
        ) : (
          <div className="space-y-4">
            {canCreate ? (
              <Button type="button" onClick={() => setCreating(true)} data-testid="version-create">
                <Plus aria-hidden />
                {t.newVersion}
              </Button>
            ) : null}
            {canCreate && (versions.data?.length ?? 0) >= 2 ? (
              <Button
                type="button"
                variant="outline"
                className="ml-2"
                onClick={() => setReassigning(true)}
                data-testid="version-reassign"
              >
                {fg.reassign.open}
              </Button>
            ) : null}
            {versions.isLoading ? (
              <LoadingSkeleton variant="card" />
            ) : versions.error ? (
              <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
            ) : versions.data && versions.data.length > 0 ? (
              <ol className="space-y-3">
                {versions.data.map((v) => (
                  <li key={v.id} className="space-y-2 rounded-lg border p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold">{t.versionNo(v.version)}</h3>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(v.createdAt)}
                      </span>
                    </div>
                    <FeatureChips features={v.features} />
                    <RoyaltySummary version={v} />
                    <PackageItemsList versionId={v.id} />
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState title={t.versionsEmpty} />
            )}
          </div>
        )}
        {reassigning && versions.data ? (
          <ReassignVersionsDialog
            packageId={pkg.id}
            versions={versions.data}
            onOpenChange={setReassigning}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
