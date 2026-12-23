import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ACADEMY_ASSIGNMENT_TARGETS,
  PERMISSIONS,
  ROLE_CODES,
  ROLE_LABELS,
  type AcademyAssignmentTarget,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { SearchInput } from '@/components/common/SearchInput';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { academyApi } from '@/shared/api/academy-api';
import { branchesApi } from '@/shared/api/branches-api';
import { employeesApi } from '@/shared/api/employees-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { academyKeys, dueDateToIso } from './academy-utils';

interface Values {
  courseId: string;
  targetType: AcademyAssignmentTarget;
  employeeIds: string[];
  roleCode: string;
  branchId: string;
  organizationId: string;
  dueDate: string;
}

/** Назначение опубликованного курса: сотрудникам, роли, филиалу или организации. */
export function AssignDialog({
  courseId,
  onOpenChange,
}: {
  courseId?: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().acad.assign;
  const labels = useMessages().acad.targets;
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const schema = z
    .object({
      courseId: z.string().min(1, t.courseRequired),
      targetType: z.enum(ACADEMY_ASSIGNMENT_TARGETS),
      employeeIds: z.array(z.string()),
      roleCode: z.string(),
      branchId: z.string(),
      organizationId: z.string(),
      dueDate: z.string().refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), t.dueInvalid),
    })
    .superRefine((v, ctx) => {
      if (v.targetType === 'EMPLOYEE' && v.employeeIds.length === 0)
        ctx.addIssue({ code: 'custom', path: ['employeeIds'], message: t.employeesRequired });
      if (v.targetType === 'ROLE' && !v.roleCode)
        ctx.addIssue({ code: 'custom', path: ['roleCode'], message: t.roleRequired });
      if (v.targetType === 'BRANCH' && !v.branchId)
        ctx.addIssue({ code: 'custom', path: ['branchId'], message: t.branchRequired });
      if (v.targetType === 'ORGANIZATION' && !v.organizationId)
        ctx.addIssue({ code: 'custom', path: ['organizationId'], message: t.organizationRequired });
    });
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      courseId: courseId ?? '',
      targetType: 'EMPLOYEE',
      employeeIds: [],
      roleCode: '',
      branchId: '',
      organizationId: '',
      dueDate: '',
    },
  });
  const { errors } = form.formState;
  const target = useWatch({ control: form.control, name: 'targetType' });
  const selected = useWatch({ control: form.control, name: 'employeeIds' });
  const courses = useQuery({
    queryKey: [...academyKeys.courses, 'published-options'],
    queryFn: () => academyApi.listCourses({ status: 'PUBLISHED', pageSize: 100 }),
    staleTime: 30_000,
  });
  const employees = useQuery({
    queryKey: ['academy', 'assign-employees', search],
    queryFn: () => employeesApi.list({ search: search || undefined, pageSize: 30 }),
    enabled: target === 'EMPLOYEE',
  });
  const branches = useQuery({
    queryKey: ['academy', 'assign-branches'],
    queryFn: () => branchesApi.list({ status: 'ACTIVE', pageSize: 100 }),
    enabled: target === 'BRANCH',
  });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.ACADEMY_ASSIGN],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.ACADEMY_ASSIGN),
    enabled: target === 'ORGANIZATION',
    staleTime: 60_000,
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      academyApi.assign({
        courseId: v.courseId,
        targetType: v.targetType,
        ...(v.targetType === 'EMPLOYEE' ? { employeeIds: v.employeeIds } : {}),
        ...(v.targetType === 'ROLE' ? { roleCode: v.roleCode } : {}),
        ...(v.targetType === 'BRANCH' ? { branchId: v.branchId } : {}),
        ...(v.targetType === 'ORGANIZATION' ? { organizationId: v.organizationId } : {}),
        dueAt: v.dueDate ? dueDateToIso(v.dueDate) : null,
      }),
    onSuccess: async (r) => {
      if (r.created === 0 && r.total === 0) toast.warning(t.nobody);
      else toast.success(t.done(r.created, r.skipped));
      await qc.invalidateQueries({ queryKey: academyKeys.all });
      onOpenChange(false);
    },
  });
  const empList = (employees.data?.items ?? []).filter((e) => e.status !== 'DISMISSED');

  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          data-testid="assign-form"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <FormField label={t.course} required error={errors.courseId}>
            <Controller
              control={form.control}
              name="courseId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.course}>
                    <SelectValue placeholder={t.coursePlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {(courses.data?.items ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {courses.data && courses.data.items.length === 0 ? (
            <p role="status" className="text-xs text-muted-foreground">
              {t.courseEmpty}
            </p>
          ) : null}
          <FormField label={t.target} required>
            <Controller
              control={form.control}
              name="targetType"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger className="w-full" aria-label={t.target}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ACADEMY_ASSIGNMENT_TARGETS.map((x) => (
                      <SelectItem key={x} value={x}>
                        {labels[x]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>

          {target === 'EMPLOYEE' ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t.employees}</legend>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={t.employeesSearch}
                label={t.employeesSearch}
              />
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t.selected(selected.length)}
              </p>
              {employees.isError ? (
                <p role="alert" className="text-sm text-destructive">
                  {t.employeesError}
                </p>
              ) : employees.isLoading ? (
                <p role="status" className="text-sm text-muted-foreground">
                  …
                </p>
              ) : empList.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.employeesEmpty}</p>
              ) : (
                <Controller
                  control={form.control}
                  name="employeeIds"
                  render={({ field }) => (
                    <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
                      {empList.map((e) => {
                        const id = `asg-emp-${e.id}`;
                        const checked = field.value.includes(e.id);
                        return (
                          <li key={e.id} className="flex items-center gap-2 p-2">
                            <Checkbox
                              id={id}
                              checked={checked}
                              onCheckedChange={(c) =>
                                field.onChange(
                                  c === true
                                    ? [...field.value, e.id]
                                    : field.value.filter((x) => x !== e.id),
                                )
                              }
                            />
                            <Label htmlFor={id} className="flex-1 font-normal">
                              {e.fullName}
                              {e.branch ? (
                                <span className="text-muted-foreground"> · {e.branch.name}</span>
                              ) : null}
                            </Label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                />
              )}
              {errors.employeeIds?.message ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {errors.employeeIds.message}
                </p>
              ) : null}
            </fieldset>
          ) : null}
          {target === 'ROLE' ? (
            <FormField label={t.role} required error={errors.roleCode}>
              <Controller
                control={form.control}
                name="roleCode"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full" aria-label={t.role}>
                      <SelectValue placeholder={t.rolePlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLE_CODES.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          ) : null}
          {target === 'BRANCH' ? (
            <FormField label={t.branch} required error={errors.branchId}>
              <Controller
                control={form.control}
                name="branchId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full" aria-label={t.branch}>
                      <SelectValue placeholder={t.branchPlaceholder} />
                    </SelectTrigger>
                    <SelectContent>
                      {(branches.data?.items ?? []).map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          ) : null}
          {target === 'ORGANIZATION' ? (
            <FormField label={t.organization} required error={errors.organizationId}>
              <Controller
                control={form.control}
                name="organizationId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full" aria-label={t.organization}>
                      <SelectValue placeholder={t.organizationPlaceholder} />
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
          ) : null}
          <FormField label={t.due} error={errors.dueDate} description={t.dueHint}>
            <ControlledDateField control={form.control} name="dueDate" min={todayInAlmaty()} />
          </FormField>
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
            <Button type="submit" disabled={mutation.isPending} data-testid="assign-submit">
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
