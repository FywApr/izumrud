import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { libraryApi } from '@/shared/api/library-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { libraryKeys } from './library-utils';

const NETWORK = '__network__';

/** Управление разделами библиотеки: добавление и архивирование (сетевые — только область «Сеть»). */
export function CategoriesDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useMessages().lib.categories;
  const { can, canNetwork } = useAuth();
  const network = canNetwork(PERMISSIONS.LIBRARY_MANAGE);
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: [...libraryKeys.categories, 'all'],
    queryFn: () => libraryApi.listCategories({ archived: true }),
  });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.LIBRARY_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.LIBRARY_MANAGE),
    staleTime: 60_000,
  });
  const schema = z.object({
    title: z.string().trim().min(1, t.nameRequired).max(255, t.nameTooLong),
    owner: z.string().min(1, t.nameRequired),
  });
  const form = useForm<{ title: string; owner: string }>({
    resolver: zodResolver(schema) as never,
    defaultValues: { title: '', owner: network ? NETWORK : '' },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: libraryKeys.categories });
  const add = useMutation({
    mutationFn: (v: { title: string; owner: string }) =>
      libraryApi.createCategory({
        title: v.title.trim(),
        organizationId: v.owner === NETWORK ? null : v.owner,
      }),
    onSuccess: async () => {
      toast.success(t.added);
      form.reset({ title: '', owner: form.getValues('owner') });
      await refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (c: { id: string; archived: boolean }) =>
      c.archived ? libraryApi.restoreCategory(c.id) : libraryApi.archiveCategory(c.id),
    onSuccess: () => refresh(),
  });
  const mayEdit = (organizationId: string | null) =>
    organizationId === null ? network : can(PERMISSIONS.LIBRARY_MANAGE);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.text}</DialogDescription>
        </DialogHeader>
        {list.isError ? (
          <ErrorState title={t.loadError} error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isLoading ? (
          <p className="text-sm text-muted-foreground" role="status">
            …
          </p>
        ) : (list.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.empty}</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {(list.data ?? []).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 p-3">
                <span className="min-w-0 flex-1 font-medium break-words">{c.title}</span>
                <StatusBadge
                  label={c.organizationId === null ? t.network : t.organization}
                  tone="neutral"
                />
                <span className="text-xs text-muted-foreground">
                  {t.materials(c.materialsCount)}
                </span>
                {c.archived ? <StatusBadge label={t.archivedMark} tone="warning" /> : null}
                {mayEdit(c.organizationId) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate({ id: c.id, archived: c.archived })}
                  >
                    {c.archived ? t.restore : t.archive}
                    <span className="sr-only"> {c.title}</span>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {toggle.error ? (
          <p role="alert" className="text-sm text-destructive">
            {actionErrorMessage(toggle.error, t.failed)}
          </p>
        ) : null}
        <form
          noValidate
          className="space-y-3 border-t pt-4"
          onSubmit={form.handleSubmit((v) => add.mutate(v))}
        >
          <FormField label={t.name} required error={form.formState.errors.title}>
            <Input maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={t.owner} required error={form.formState.errors.owner}>
            <Controller
              control={form.control}
              name="owner"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.owner}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {network ? <SelectItem value={NETWORK}>{t.network}</SelectItem> : null}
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
          {add.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(add.error, t.failed)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.close}
            </Button>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending ? t.adding : t.add}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
