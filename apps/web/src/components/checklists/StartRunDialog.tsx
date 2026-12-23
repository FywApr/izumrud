import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { branchesApi } from '@/shared/api/branches-api';
import { checklistsApi, type RunKind } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys, DATE_RE } from './checklist-utils';

interface Values {
  templateId: string;
  branchId: string;
  performedOn: string;
}

/**
 * Начало прохождения чек-листа / аудита филиала. Шаблон назначается заранее; если назначения нет для
 * исполнителя в филиале, сервер отвечает отказом — сообщение показывается в диалоге.
 */
export function StartRunDialog({
  kind,
  templateId,
  organizationId,
  onOpenChange,
}: {
  kind: RunKind;
  /** Шаблон задан (запуск из карточки шаблона). */
  templateId?: string;
  /** Ограничение филиалов организацией (запуск из карточки франчайзи). */
  organizationId?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().cl;
  const t = m.start;
  const audit = kind === 'AUDIT';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const schema = z.object({
    templateId: z.string().min(1, t.templateRequired),
    branchId: z.string().min(1, t.branchRequired),
    performedOn: z.string().refine((v) => v === '' || DATE_RE.test(v), t.dateInvalid),
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: { templateId: templateId ?? '', branchId: '', performedOn: todayInAlmaty() },
  });
  const { errors } = form.formState;
  const selectedTemplate = useWatch({ control: form.control, name: 'templateId' });

  const templates = useQuery({
    queryKey: [...checklistKeys.templates, 'startable', kind, organizationId ?? null],
    queryFn: () =>
      checklistsApi.listTemplates({
        purpose: kind,
        archived: false,
        pageSize: 100,
        ...(organizationId ? { organizationId } : {}),
      }),
    enabled: !templateId,
  });
  const detail = useQuery({
    queryKey: checklistKeys.template(templateId ?? ''),
    queryFn: () => checklistsApi.getTemplate(templateId!),
    enabled: Boolean(templateId),
  });
  const startable = (templates.data?.items ?? []).filter((x) => x.publishedVersion !== null);
  const chosen = startable.find((x) => x.id === selectedTemplate);
  const ownerOrg = templateId
    ? (detail.data?.organizationId ?? undefined)
    : (chosen?.organizationId ?? undefined);
  const branchOrg = ownerOrg ?? organizationId;
  const branches = useQuery({
    queryKey: ['checklists', 'start-branches', branchOrg ?? null],
    queryFn: () =>
      branchesApi.list({
        status: 'ACTIVE',
        pageSize: 100,
        ...(branchOrg ? { organizationId: branchOrg } : {}),
      }),
    enabled: !templateId || !detail.isLoading,
  });

  const start = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.startRun(kind, {
        templateId: v.templateId,
        branchId: v.branchId,
        ...(v.performedOn ? { performedOn: v.performedOn } : {}),
      }),
    onSuccess: async (run) => {
      await qc.invalidateQueries({ queryKey: checklistKeys.runs });
      onOpenChange(false);
      void navigate(`/checklists/${audit ? 'audits' : 'runs'}/${run.id}`);
    },
  });

  const loadError = templates.error ?? detail.error ?? branches.error;
  return (
    <Dialog open onOpenChange={(o) => !start.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => start.mutate(v))}
          noValidate
          className="space-y-4"
          data-testid="start-run-form"
        >
          <DialogHeader>
            <DialogTitle>{audit ? t.auditTitle : t.title}</DialogTitle>
            <DialogDescription>{audit ? t.auditText : t.text}</DialogDescription>
          </DialogHeader>
          {!templateId ? (
            <FormField label={t.template} required error={errors.templateId}>
              <Controller
                control={form.control}
                name="templateId"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(v) => {
                      field.onChange(v);
                      form.setValue('branchId', '');
                    }}
                    disabled={templates.isLoading}
                  >
                    <SelectTrigger className="w-full" aria-label={t.template}>
                      <SelectValue
                        placeholder={templates.isLoading ? t.loading : t.templatePlaceholder}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {startable.map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          ) : null}
          {!templateId && !templates.isLoading && startable.length === 0 && !templates.error ? (
            <p className="text-sm text-muted-foreground">{t.noTemplates}</p>
          ) : null}
          <FormField label={t.branch} required error={errors.branchId}>
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={branches.isLoading}
                >
                  <SelectTrigger className="w-full" aria-label={t.branch}>
                    <SelectValue
                      placeholder={branches.isLoading ? t.loading : t.branchPlaceholder}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {(branches.data?.items ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                        {branchOrg ? '' : ` · ${b.organization.name}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.date} error={errors.performedOn}>
            <ControlledDateField control={form.control} name="performedOn" />
          </FormField>
          {loadError ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(loadError, t.loadError)}
            </p>
          ) : null}
          {start.error ? (
            <p role="alert" className="text-sm text-destructive" data-testid="start-error">
              {actionErrorMessage(start.error, t.startError)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={start.isPending}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={start.isPending} data-testid="start-submit">
              {start.isPending ? t.starting : audit ? t.startAudit : t.start}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
