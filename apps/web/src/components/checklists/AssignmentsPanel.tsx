import { zodResolver } from '@hookform/resolvers/zod';
import {
  CHECKLIST_ASSIGNMENT_TARGETS,
  PERMISSIONS,
  type ChecklistAssignmentTarget,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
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
import { accessApi } from '@/shared/api/endpoints';
import { branchesApi } from '@/shared/api/branches-api';
import { checklistsApi, type AssignmentView } from '@/shared/api/checklists-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useMessages } from '@/shared/i18n';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys } from './checklist-utils';
import { EmployeeCandidatePicker } from './EmployeeCandidatePicker';

interface Values {
  targetType: ChecklistAssignmentTarget;
  organizationId: string;
  branchId: string;
  roleId: string;
  userId: string;
}

function describe(
  a: AssignmentView,
  t: ReturnType<typeof useMessages>['cl']['assignments'],
): string {
  switch (a.targetType) {
    case 'ORGANIZATION':
      return t.targetOrganization;
    case 'BRANCH':
      return `${t.targetBranch}: ${a.branchName ?? '—'}`;
    case 'ROLE':
      return `${t.targetRole}: ${a.role?.name ?? '—'}${a.branchName ? ` · ${a.branchName}` : ''}`;
    case 'EMPLOYEE':
      return `${t.targetEmployee}: ${a.user?.fullName ?? '—'}`;
  }
}

function AssignmentDialog({
  templateId,
  templateOrganizationId,
  onOpenChange,
}: {
  templateId: string;
  templateOrganizationId: string | null;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().cl.assignments;
  const qc = useQueryClient();
  const schema = z
    .object({
      targetType: z.enum(CHECKLIST_ASSIGNMENT_TARGETS),
      organizationId: z.string().min(1, t.organizationRequired),
      branchId: z.string(),
      roleId: z.string(),
      userId: z.string(),
    })
    .superRefine((v, ctx) => {
      const need = (cond: boolean, path: keyof Values, message: string) =>
        cond && ctx.addIssue({ code: 'custom', path: [path], message });
      need(v.targetType === 'BRANCH' && !v.branchId, 'branchId', t.branchRequired);
      need(v.targetType === 'ROLE' && !v.roleId, 'roleId', t.roleRequired);
      need(v.targetType === 'EMPLOYEE' && !v.userId, 'userId', t.employeeRequired);
    });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      targetType: 'ORGANIZATION',
      organizationId: templateOrganizationId ?? '',
      branchId: '',
      roleId: '',
      userId: '',
    },
  });
  const { errors } = form.formState;
  const targetType = useWatch({ control: form.control, name: 'targetType' });
  const organizationId = useWatch({ control: form.control, name: 'organizationId' });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE),
    staleTime: 60_000,
  });
  const branches = useQuery({
    queryKey: ['checklists', 'assign-branches', organizationId],
    queryFn: () => branchesApi.list({ organizationId, status: 'ACTIVE', pageSize: 100 }),
    enabled: Boolean(organizationId) && (targetType === 'BRANCH' || targetType === 'ROLE'),
  });
  const roles = useQuery({
    queryKey: ['access', 'roles'],
    queryFn: () => accessApi.roles(),
    enabled: targetType === 'ROLE',
    retry: false,
  });
  const create = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.createAssignment(templateId, {
        targetType: v.targetType,
        organizationId: v.organizationId,
        ...(v.targetType === 'BRANCH' || (v.targetType === 'ROLE' && v.branchId)
          ? { branchId: v.branchId }
          : {}),
        ...(v.targetType === 'ROLE' ? { roleId: v.roleId } : {}),
        ...(v.targetType === 'EMPLOYEE' ? { userId: v.userId } : {}),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.assignments(templateId) });
      await qc.invalidateQueries({ queryKey: checklistKeys.templates });
      toast.success(t.created);
      onOpenChange(false);
    },
  });

  const picker = (
    name: 'branchId' | 'roleId',
    label: string,
    loading: boolean,
    loadError: unknown,
    options: { value: string; label: string }[],
    optional = false,
  ) => (
    <FormField
      label={label}
      required={!optional}
      error={
        errors[name] ?? (loadError ? actionErrorMessage(loadError, t.listUnavailable) : undefined)
      }
    >
      <Controller
        control={form.control}
        name={name}
        render={({ field }) => (
          <Select
            value={field.value || (optional ? '__any__' : '')}
            onValueChange={(v) => field.onChange(v === '__any__' ? '' : v)}
            disabled={loading || Boolean(loadError)}
          >
            <SelectTrigger className="w-full" aria-label={label}>
              <SelectValue placeholder={loading ? t.loading : t.choose} />
            </SelectTrigger>
            <SelectContent>
              {optional ? <SelectItem value="__any__">{t.anyBranch}</SelectItem> : null}
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />
    </FormField>
  );

  return (
    <Dialog open onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent>
        <form
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t.addTitle}</DialogTitle>
            <DialogDescription>{t.addText}</DialogDescription>
          </DialogHeader>
          <FormField label={t.target} required>
            <Controller
              control={form.control}
              name="targetType"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    field.onChange(v);
                    form.setValue('branchId', '');
                    form.setValue('roleId', '');
                    form.setValue('userId', '');
                  }}
                >
                  <SelectTrigger className="w-full" aria-label={t.target}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CHECKLIST_ASSIGNMENT_TARGETS.map((x) => (
                      <SelectItem key={x} value={x}>
                        {t.targets[x]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={t.organization} required error={errors.organizationId}>
            <Controller
              control={form.control}
              name="organizationId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    field.onChange(v);
                    form.setValue('branchId', '');
                    form.setValue('userId', '');
                  }}
                  disabled={orgs.isLoading || Boolean(templateOrganizationId)}
                >
                  <SelectTrigger className="w-full" aria-label={t.organization}>
                    <SelectValue placeholder={orgs.isLoading ? t.loading : t.choose} />
                  </SelectTrigger>
                  <SelectContent>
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
          {targetType === 'BRANCH'
            ? picker(
                'branchId',
                t.targetBranch,
                branches.isLoading,
                branches.error,
                (branches.data?.items ?? []).map((b) => ({ value: b.id, label: b.name })),
              )
            : null}
          {targetType === 'ROLE'
            ? picker(
                'roleId',
                t.targetRole,
                roles.isLoading,
                roles.error,
                (roles.data ?? []).map((r) => ({ value: r.id, label: r.name })),
              )
            : null}
          {targetType === 'ROLE'
            ? picker(
                'branchId',
                t.roleBranch,
                branches.isLoading,
                branches.error,
                (branches.data?.items ?? []).map((b) => ({ value: b.id, label: b.name })),
                true,
              )
            : null}
          {targetType === 'EMPLOYEE' && organizationId ? (
            <Controller
              control={form.control}
              name="userId"
              render={({ field }) => (
                <EmployeeCandidatePicker
                  organizationId={organizationId}
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.userId}
                />
              )}
            />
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
            <Button type="submit" disabled={create.isPending} data-testid="assignment-submit">
              {create.isPending ? t.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Назначения шаблона: организация, филиал, роль или сотрудник. Прохождение возможно только по назначенному шаблону.
 * Назначения закрываются, а не удаляются (история сохраняется на сервере).
 */
export function AssignmentsPanel({
  templateId,
  organizationId,
  canManage,
  archived,
  published,
}: {
  templateId: string;
  organizationId: string | null;
  canManage: boolean;
  archived: boolean;
  published: boolean;
}) {
  const t = useMessages().cl.assignments;
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const query = useQuery({
    queryKey: checklistKeys.assignments(templateId),
    queryFn: () => checklistsApi.listAssignments(templateId),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => checklistsApi.revokeAssignment(templateId, id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.assignments(templateId) });
      await qc.invalidateQueries({ queryKey: checklistKeys.templates });
      toast.success(t.revoked);
    },
  });
  const canAdd = canManage && !archived && published;
  return (
    <section
      className="surface space-y-3 p-4"
      aria-labelledby="assignments-title"
      data-testid="assignments"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="assignments-title" className="text-base font-semibold">
          {t.title}
        </h2>
        {canAdd ? (
          <Button type="button" onClick={() => setAdding(true)} data-testid="assignment-add">
            <Plus aria-hidden />
            {t.add}
          </Button>
        ) : null}
      </div>
      {canManage && !published ? (
        <p className="text-sm text-muted-foreground">{t.needPublished}</p>
      ) : null}
      {query.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {query.error ? (
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data && query.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : null}
      {query.data && query.data.length > 0 ? (
        <ul className="divide-y rounded-lg border">
          {query.data.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 text-sm break-words">{describe(a, t)}</span>
              {canManage ? (
                <ConfirmDialog
                  destructive
                  title={t.revokeTitle}
                  description={t.revokeText}
                  confirmLabel={t.revoke}
                  onConfirm={async () => {
                    try {
                      await revoke.mutateAsync(a.id);
                    } catch {
                      // ошибка показана под списком
                    }
                  }}
                  trigger={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`${t.revoke}: ${describe(a, t)}`}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {revoke.error ? (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(revoke.error, t.error)}
        </p>
      ) : null}
      {adding ? (
        <AssignmentDialog
          templateId={templateId}
          templateOrganizationId={organizationId}
          onOpenChange={setAdding}
        />
      ) : null}
    </section>
  );
}
