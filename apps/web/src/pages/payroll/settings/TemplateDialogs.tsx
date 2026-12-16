import { ROLE_CODES, ROLE_LABELS, type MotivationTemplateView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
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
import { employeesApi } from '@/shared/api/employees-api';
import { payrollApi } from '@/shared/api/payroll-api';
import { useMessages } from '@/shared/i18n';
import { FieldSelect } from '@/pages/employees/FieldSelect';
import { ServerError } from './payroll-ui';
import { currentMonth, formatMonthLabel } from './payroll-format';
import {
  draftFromVersion,
  draftToInput,
  emptyDraft,
  hasErrors,
  monthOf,
  nextMonth,
  validateDraft,
  type VersionDraft,
} from './template-draft';
import { TemplateVersionFields } from './TemplateVersionFields';

type Binding = 'none' | 'position' | 'role';

/** Создание шаблона с первой версией (ТЗ 2.3.13). */
export function TemplateCreateDialog({
  organizationId,
  open,
  onOpenChange,
  onCreated,
}: {
  organizationId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (t: MotivationTemplateView) => void;
}) {
  const m = useMessages().pay;
  const t = m.templates;
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [binding, setBinding] = useState<Binding>('none');
  const [positionId, setPositionId] = useState('');
  const [roleCode, setRoleCode] = useState('');
  const [draft, setDraft] = useState<VersionDraft>(() => emptyDraft(currentMonth()));
  const [submitted, setSubmitted] = useState(false);
  const positions = useQuery({
    queryKey: ['positions', 'ACTIVE'],
    queryFn: () => employeesApi.positions('ACTIVE'),
    enabled: open,
  });
  const errors = validateDraft(draft, m.validation);
  const bindingMissing =
    (binding === 'position' && !positionId) || (binding === 'role' && !roleCode);
  const nameMissing = name.trim() === '';
  const mutation = useMutation({
    mutationFn: () =>
      payrollApi.createTemplate({
        organizationId,
        name: name.trim(),
        ...(binding === 'position' ? { positionId } : {}),
        ...(binding === 'role' ? { roleCode } : {}),
        ...draftToInput(draft),
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'templates'] });
      toast.success(m.common.saved);
      onCreated(created);
      onOpenChange(false);
    },
  });
  const submit = () => {
    setSubmitted(true);
    if (nameMissing || bindingMissing || hasErrors(errors)) return;
    mutation.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t.form.createTitle}</DialogTitle>
          <DialogDescription>{t.hint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label={t.form.name}
              required
              error={submitted && nameMissing ? m.validation.required : undefined}
            >
              <Input maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
            </FormField>
            <FormField label={t.form.binding}>
              <FieldSelect
                value={binding}
                onChange={(x) => setBinding(x as Binding)}
                options={[
                  { value: 'none', label: t.form.bindingNone },
                  { value: 'position', label: t.form.bindingPosition },
                  { value: 'role', label: t.form.bindingRole },
                ]}
              />
            </FormField>
            {binding === 'position' ? (
              <FormField
                label={t.form.position}
                required
                error={submitted && !positionId ? m.validation.required : undefined}
              >
                <FieldSelect
                  value={positionId}
                  onChange={setPositionId}
                  options={(positions.data ?? [])
                    .filter((p) => p.organizationId === organizationId)
                    .map((p) => ({ value: p.id, label: p.name }))}
                />
              </FormField>
            ) : null}
            {binding === 'role' ? (
              <FormField
                label={t.form.role}
                required
                error={submitted && !roleCode ? m.validation.required : undefined}
              >
                <FieldSelect
                  value={roleCode}
                  onChange={setRoleCode}
                  options={ROLE_CODES.map((c) => ({ value: c, label: ROLE_LABELS[c] }))}
                />
              </FormField>
            ) : null}
          </div>
          <h3 className="text-sm font-semibold">{t.form.firstVersion}</h3>
          <TemplateVersionFields
            draft={draft}
            onChange={setDraft}
            errors={errors}
            submitted={submitted}
          />
          {mutation.isError ? <ServerError error={mutation.error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? m.common.saving : t.version.saveVersion}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Новая версия шаблона: должна начинаться позже последней; конфликт сервера (409) показывается явно. */
export function TemplateNewVersionDialog({
  template,
  open,
  onOpenChange,
}: {
  template: MotivationTemplateView;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().pay;
  const t = m.templates;
  const queryClient = useQueryClient();
  const last = template.versions[0];
  const lastMonth = last ? monthOf(last.validFrom) : undefined;
  const suggested = lastMonth ? nextMonth(lastMonth) : currentMonth();
  const [draft, setDraft] = useState<VersionDraft>(() =>
    last ? draftFromVersion(last, suggested) : emptyDraft(suggested),
  );
  const [submitted, setSubmitted] = useState(false);
  const errors = validateDraft(draft, m.validation, lastMonth);
  const mutation = useMutation({
    mutationFn: () => payrollApi.addTemplateVersion(template.id, draftToInput(draft)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'templates'] });
      toast.success(m.common.saved);
      onOpenChange(false);
    },
  });
  const submit = () => {
    setSubmitted(true);
    if (hasErrors(errors)) return;
    mutation.mutate();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t.detail.newVersionTitle}</DialogTitle>
          <DialogDescription>
            {template.name}
            {lastMonth ? ` · ${t.detail.lastVersionHint(formatMonthLabel(lastMonth))}` : ''}
          </DialogDescription>
        </DialogHeader>
        <TemplateVersionFields
          draft={draft}
          onChange={setDraft}
          errors={errors}
          submitted={submitted}
        />
        {mutation.isError ? <ServerError error={mutation.error} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? m.common.saving : t.version.saveVersion}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
