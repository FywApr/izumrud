import { zodResolver } from '@hookform/resolvers/zod';
import { CHECKLIST_PURPOSES, PERMISSIONS, type ChecklistPurpose } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi } from '@/shared/api/checklists-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys } from './checklist-utils';

const NETWORK = '__network__';
const NO_STANDARD = '__none__';

interface Values {
  purpose: ChecklistPurpose;
  owner: string;
  title: string;
  description: string;
  standardId: string;
}

/** Новый шаблон: сетевой (область «Сеть») или шаблон организации; тело (разделы и пункты) — в редакторе. */
export function CreateTemplateDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const m = useMessages().cl;
  const t = m.create;
  const { can, canNetwork } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const network = canNetwork(PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE);
  const schema = z.object({
    purpose: z.enum(CHECKLIST_PURPOSES),
    owner: z.string().min(1, t.ownerRequired),
    title: z.string().trim().min(1, t.titleRequired).max(255, t.titleTooLong),
    description: z.string().trim().max(4000, t.descriptionTooLong),
    standardId: z.string(),
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      purpose: 'GENERAL',
      owner: network ? NETWORK : '',
      title: '',
      description: '',
      standardId: NO_STANDARD,
    },
  });
  const { errors } = form.formState;
  const purpose = useWatch({ control: form.control, name: 'purpose' });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE),
    staleTime: 60_000,
  });
  const standards = useQuery({
    queryKey: [...checklistKeys.standards, 'options'],
    queryFn: () => checklistsApi.listStandards({ pageSize: 100 }),
    enabled: purpose === 'AUDIT' && can(PERMISSIONS.STANDARDS_READ),
  });
  const create = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.createTemplate({
        purpose: v.purpose,
        organizationId: v.owner === NETWORK ? null : v.owner,
        title: v.title.trim(),
        ...(v.description.trim() ? { description: v.description.trim() } : {}),
        ...(v.purpose === 'AUDIT' && v.standardId !== NO_STANDARD
          ? { standardId: v.standardId }
          : {}),
        sections: [],
      }),
    onSuccess: async (tpl) => {
      await qc.invalidateQueries({ queryKey: checklistKeys.templates });
      onOpenChange(false);
      void navigate(`/checklists/templates/${tpl.id}`);
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
          noValidate
          className="space-y-4"
          data-testid="template-create-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <FormField label={t.purpose} required>
            <Controller
              control={form.control}
              name="purpose"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.purpose}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHECKLIST_PURPOSES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {m.purposes[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.owner} required error={errors.owner} description={t.ownerHint}>
            <Controller
              control={form.control}
              name="owner"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.owner}>
                    <SelectValue
                      placeholder={orgs.isLoading ? m.start.loading : t.ownerPlaceholder}
                    />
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
          <FormField label={t.name} required error={errors.title}>
            <Input maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={3} maxLength={4000} {...form.register('description')} />
          </FormField>
          {purpose === 'AUDIT' && can(PERMISSIONS.STANDARDS_READ) ? (
            <FormField label={t.standard} description={t.standardHint}>
              <Controller
                control={form.control}
                name="standardId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full" aria-label={t.standard}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_STANDARD}>{t.noStandard}</SelectItem>
                      {(standards.data?.items ?? []).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.code} · {s.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          ) : null}
          {create.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(create.error, t.error)}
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
            <Button type="submit" disabled={create.isPending} data-testid="template-create-submit">
              {create.isPending ? t.creating : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
