import { zodResolver } from '@hookform/resolvers/zod';
import type { ReportTemplateConfig, ReportTemplateView } from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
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
import { Textarea } from '@/components/ui/textarea';
import { toApiError } from '@/shared/api/errors';
import { reportsApi } from '@/shared/api/reports-api';
import { useMessages } from '@/shared/i18n';
import { reportErrorMessage } from './report-utils';

export interface SaveTarget {
  mode: 'create' | 'update';
  templateId?: string;
  name: string;
  description?: string | null;
}

interface Props {
  target: SaveTarget | null;
  config: ReportTemplateConfig;
  organizationId: string | undefined;
  onClose: () => void;
  onSaved: (template: ReportTemplateView) => void;
}

/** Диалог сохранения шаблона (личный; видимость PRIVATE до решения Q-AN-02). */
export function SaveTemplateDialog({ target, config, organizationId, onClose, onSaved }: Props) {
  const m = useMessages();
  const t = m.rep.templates;
  const queryClient = useQueryClient();
  const schema = z.object({
    name: z.string().trim().min(1, t.nameRequired).max(200, t.nameMax),
    description: z.string().trim().max(1000, t.descriptionMax),
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: target?.name ?? '', description: target?.description ?? '' },
  });
  useEffect(() => {
    if (target) form.reset({ name: target.name, description: target.description ?? '' });
  }, [target, form]);

  const save = useMutation({
    mutationFn: async ({ name, description }: { name: string; description: string }) => {
      if (target?.mode === 'update' && target.templateId) {
        return reportsApi.updateTemplate(target.templateId, {
          name,
          description: description || null,
          config,
        });
      }
      return reportsApi.createTemplate({
        name,
        ...(description ? { description } : {}),
        config,
        visibility: 'PRIVATE',
        ...(organizationId ? { organizationId } : {}),
      });
    },
    onSuccess: (tpl) => {
      toast.success(target?.mode === 'update' ? t.updated : t.saved);
      void queryClient.invalidateQueries({ queryKey: ['reports', 'templates'] });
      onSaved(tpl);
    },
    onError: (e) => form.setError('root', { message: reportErrorMessage(toApiError(e), m) }),
  });

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) =>
            save.mutate({ name: v.name.trim(), description: v.description.trim() }),
          )}
        >
          <DialogHeader>
            <DialogTitle>{target?.mode === 'update' ? t.updateTitle : t.saveTitle}</DialogTitle>
            <DialogDescription>{t.visibility}</DialogDescription>
          </DialogHeader>
          <FormField
            label={t.name}
            required
            {...(form.formState.errors.name ? { error: form.formState.errors.name } : {})}
          >
            <Input autoComplete="off" maxLength={200} {...form.register('name')} />
          </FormField>
          <FormField
            label={t.description}
            {...(form.formState.errors.description
              ? { error: form.formState.errors.description }
              : {})}
          >
            <Textarea rows={3} maxLength={1000} {...form.register('description')} />
          </FormField>
          {form.formState.errors.root?.message ? (
            <p role="alert" className="text-sm text-destructive">
              {form.formState.errors.root.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? t.saving : target?.mode === 'update' ? t.saveChanges : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
