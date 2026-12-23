import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { libraryApi } from '@/shared/api/library-api';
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

/** Новая версия материала: файл либо https-ссылка; прежние версии не меняются. */
export function VersionDialog({
  materialId,
  onOpenChange,
}: {
  materialId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().lib;
  const t = m.newVersion;
  const qc = useQueryClient();
  const schema = z
    .object(contentShape(m.content))
    .superRefine((v, ctx) => refineContent(v as ContentValues, ctx, m.content));
  const form = useForm<ContentValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: contentDefaults,
  });
  const mutation = useMutation({
    mutationFn: (v: ContentValues) => libraryApi.publishVersion(materialId, contentToInput(v)),
    onSuccess: async () => {
      toast.success(t.done);
      await qc.invalidateQueries({ queryKey: libraryKeys.all });
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="version-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <ContentFields form={form} idPrefix="version" />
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
              {m.form.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.publishing : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
