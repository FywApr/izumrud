import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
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
import { Textarea } from '@/components/ui/textarea';
import { academyApi } from '@/shared/api/academy-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { academyKeys } from './academy-utils';

const NETWORK = '__network__';

interface Values {
  title: string;
  description: string;
  owner: string;
}

/** Новый курс: создаётся черновик, состав и тест настраиваются на странице курса. */
export function CreateCourseDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const t = useMessages().acad.create;
  const { canNetwork } = useAuth();
  const network = canNetwork(PERMISSIONS.ACADEMY_MANAGE);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const schema = z.object({
    title: z.string().trim().min(1, t.nameRequired).max(255, t.nameTooLong),
    description: z.string().trim().max(2000, t.descriptionTooLong),
    owner: z.string().min(1, t.ownerRequired),
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: { title: '', description: '', owner: network ? NETWORK : '' },
  });
  const { errors } = form.formState;
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.ACADEMY_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.ACADEMY_MANAGE),
    staleTime: 60_000,
  });
  const create = useMutation({
    mutationFn: (v: Values) =>
      academyApi.createCourse({
        title: v.title.trim(),
        description: v.description.trim() ? v.description.trim() : null,
        organizationId: v.owner === NETWORK ? null : v.owner,
      }),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: academyKeys.courses });
      onOpenChange(false);
      void navigate(`/academy/courses/${c.id}`);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
          data-testid="course-create-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <FormField label={t.name} required error={errors.title}>
            <Input maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={3} maxLength={2000} {...form.register('description')} />
          </FormField>
          <FormField label={t.owner} required error={errors.owner}>
            <Controller
              control={form.control}
              name="owner"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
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
          {create.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(create.error, t.failed)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={create.isPending}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? t.creating : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
