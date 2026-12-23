import { zodResolver } from '@hookform/resolvers/zod';
import {
  LIBRARY_AUDIENCES,
  LIBRARY_AUDIENCE_LABELS,
  LIBRARY_MATERIAL_KINDS,
  LIBRARY_MATERIAL_KIND_LABELS,
  PERMISSIONS,
  type LibraryAudience,
  type LibraryMaterialDetailView,
  type LibraryMaterialKind,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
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
import { libraryApi } from '@/shared/api/library-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { ContentFields } from './ContentFields';
import {
  contentDefaults,
  contentShape,
  contentToInput,
  refineContent,
  type ContentValues,
} from './content-schema';
import { libraryKeys } from './library-utils';

const NETWORK = '__network__';
const NONE = '__none__';

interface Values extends ContentValues {
  kind: LibraryMaterialKind;
  title: string;
  description: string;
  owner: string;
  categoryId: string;
  audiences: LibraryAudience[];
}

/**
 * Создание материала (с первой версией: файл либо ссылка) и правка его параметров. При создании материала
 * сети нужна область «Сеть»; иначе выбирается организация из доступных пользователю.
 */
export function MaterialFormDialog({
  material,
  onOpenChange,
}: {
  material?: LibraryMaterialDetailView;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().lib;
  const t = m.form;
  const edit = Boolean(material);
  const { canNetwork } = useAuth();
  const network = canNetwork(PERMISSIONS.LIBRARY_MANAGE);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const schema = z
    .object({
      kind: z.enum(LIBRARY_MATERIAL_KINDS),
      title: z.string().trim().min(1, t.titleRequired).max(255, t.titleTooLong),
      description: z.string().trim().max(2000, t.descriptionTooLong),
      owner: z.string(),
      categoryId: z.string(),
      audiences: z.array(z.enum(LIBRARY_AUDIENCES)),
      ...contentShape(m.content),
    })
    .superRefine((v, ctx) => {
      if (edit) return;
      if (!v.owner) ctx.addIssue({ code: 'custom', path: ['owner'], message: t.ownerRequired });
      refineContent(v as ContentValues, ctx, m.content);
    });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      kind: material?.kind ?? 'METHODICAL',
      title: material?.title ?? '',
      description: material?.description ?? '',
      owner: material ? (material.organizationId ?? NETWORK) : network ? NETWORK : '',
      categoryId: material?.category?.id ?? NONE,
      audiences: material?.audiences ?? [],
      ...contentDefaults,
    },
  });
  const { errors } = form.formState;
  const owner = useWatch({ control: form.control, name: 'owner' });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.LIBRARY_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.LIBRARY_MANAGE),
    staleTime: 60_000,
    enabled: !edit,
  });
  const categories = useQuery({
    queryKey: libraryKeys.categories,
    queryFn: () => libraryApi.listCategories(),
    staleTime: 30_000,
  });
  const ownerId = owner === NETWORK ? null : owner;
  const sections = (categories.data ?? []).filter(
    (c) => !c.archived && (c.organizationId === null || c.organizationId === ownerId),
  );
  const mutation = useMutation({
    mutationFn: async (v: Values) => {
      const common = {
        kind: v.kind,
        title: v.title.trim(),
        categoryId: v.categoryId === NONE ? null : v.categoryId,
        description: v.description.trim() ? v.description.trim() : null,
        audiences: v.audiences,
      };
      if (material) return { saved: await libraryApi.updateMaterial(material.id, common) };
      const created = await libraryApi.createMaterial({
        ...common,
        organizationId: v.owner === NETWORK ? null : v.owner,
      });
      try {
        await libraryApi.publishVersion(created.id, contentToInput(v));
        return { saved: created, versionFailed: false };
      } catch {
        // Материал уже создан: пользователь может загрузить содержимое на его странице.
        return { saved: created, versionFailed: true };
      }
    },
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: libraryKeys.all });
      if (edit) toast.success(t.saved);
      else if (r.versionFailed) toast.warning(t.createdNoVersion);
      else toast.success(t.created);
      onOpenChange(false);
      if (!edit) void navigate(`/library/${r.saved.id}`);
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="material-form"
        >
          <DialogHeader>
            <DialogTitle>{edit ? t.editTitle : t.createTitle}</DialogTitle>
            <DialogDescription>{edit ? material?.title : t.createText}</DialogDescription>
          </DialogHeader>
          <FormField label={t.title} required error={errors.title}>
            <Input maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={t.kind} required>
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.kind}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LIBRARY_MATERIAL_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {LIBRARY_MATERIAL_KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {!edit ? (
            <FormField label={t.owner} required error={errors.owner} description={t.ownerHint}>
              <Controller
                control={form.control}
                name="owner"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(v) => {
                      field.onChange(v);
                      form.setValue('categoryId', NONE);
                    }}
                  >
                    <SelectTrigger className="w-full" aria-label={t.owner}>
                      <SelectValue placeholder={t.ownerPlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      {network ? <SelectItem value={NETWORK}>{t.ownerNetwork}</SelectItem> : null}
                      {(orgs.data ?? []).map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          ) : null}
          <FormField label={t.section}>
            <Controller
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.section}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t.sectionNone}</SelectItem>
                    {sections.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={3} maxLength={2000} {...form.register('description')} />
          </FormField>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t.audiences}</legend>
            <p className="text-xs text-muted-foreground">{t.audiencesHint}</p>
            <Controller
              control={form.control}
              name="audiences"
              render={({ field }) => (
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {LIBRARY_AUDIENCES.map((a) => {
                    const id = `aud-${a}`;
                    const checked = field.value.includes(a);
                    return (
                      <div key={a} className="flex items-center gap-2">
                        <Checkbox
                          id={id}
                          checked={checked}
                          onCheckedChange={(c) =>
                            field.onChange(
                              c === true ? [...field.value, a] : field.value.filter((x) => x !== a),
                            )
                          }
                        />
                        <Label htmlFor={id}>{LIBRARY_AUDIENCE_LABELS[a]}</Label>
                      </div>
                    );
                  })}
                </div>
              )}
            />
          </fieldset>
          {!edit ? (
            <ContentFields
              form={form as unknown as Parameters<typeof ContentFields>[0]['form']}
              idPrefix="material"
            />
          ) : null}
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
            <Button type="submit" disabled={mutation.isPending} data-testid="material-submit">
              {mutation.isPending ? t.saving : edit ? t.submitEdit : t.submitCreate}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
