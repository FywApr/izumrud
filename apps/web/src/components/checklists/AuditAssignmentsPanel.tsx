import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type AuditAssignmentStatus, type AuditAssignmentView } from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Undo2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { cn } from '@/lib/utils';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { branchesApi } from '@/shared/api/branches-api';
import { checklistsApi } from '@/shared/api/checklists-api';
import { organizationsApi } from '@/shared/api/organizations-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatDate } from '@/shared/lib/format';
import { checklistKeys } from './checklist-utils';
import { ALL_VALUE, type ListFilters } from './list-filters';

const NONE = '__none__';
const STATUS_TONE: Record<AuditAssignmentStatus, StatusTone> = {
  PENDING: 'info',
  COMPLETED: 'success',
  REVOKED: 'neutral',
};
const KEY = [...checklistKeys.all, 'audit-assignments'] as const;

function CreateAssignmentDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const t = useMessages().fg.assignments;
  const common = useMessages().common;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        templateId: z.string().min(1, t.chooseTemplate),
        organizationId: z.string().min(1, t.chooseOrganization),
        branchId: z.string(),
        auditorUserId: z.string(),
        dueOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, t.dueRequired)
          .refine((v) => v >= todayInAlmaty(), t.dueInPast),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      templateId: '',
      organizationId: '',
      branchId: NONE,
      auditorUserId: NONE,
      dueOn: '',
    },
  });
  const organizationId = useWatch({ control: form.control, name: 'organizationId' });
  const errors = form.formState.errors;
  const templates = useQuery({
    queryKey: [...checklistKeys.templates, 'audit-options'],
    queryFn: () =>
      checklistsApi.listTemplates({ purpose: 'AUDIT', archived: false, pageSize: 100 }),
  });
  const orgs = useQuery({
    queryKey: ['accessible-organizations', PERMISSIONS.AUDITS_MANAGE],
    queryFn: () => organizationsApi.accessible(PERMISSIONS.AUDITS_MANAGE),
  });
  const branches = useQuery({
    queryKey: ['branches', 'list', { organizationId, pick: 'audit-assignment' }],
    queryFn: () => branchesApi.list({ organizationId, pageSize: 100, sort: 'name', order: 'asc' }),
    enabled: Boolean(organizationId),
  });
  const auditors = useQuery({
    queryKey: ['checklists', 'employee-candidates', organizationId, ''],
    queryFn: () => checklistsApi.employeeCandidates({ organizationId }),
    enabled: Boolean(organizationId),
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      checklistsApi.createAuditAssignment({
        templateId: v.templateId,
        organizationId: v.organizationId,
        dueOn: v.dueOn,
        ...(v.branchId !== NONE ? { branchId: v.branchId } : {}),
        ...(v.auditorUserId !== NONE ? { auditorUserId: v.auditorUserId } : {}),
      }),
    onSuccess: async () => {
      toast.success(t.created);
      await qc.invalidateQueries({ queryKey: KEY });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.createFailed)),
  });
  const trigger = (label: string, placeholder: string) => (
    <SelectTrigger aria-label={label} className="w-full">
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
  );
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.create}</DialogTitle>
          <DialogDescription>{t.createDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.template} required error={errors.templateId}>
            <Controller
              control={form.control}
              name="templateId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  {trigger(t.template, t.chooseTemplate)}
                  <SelectContent>
                    {(templates.data?.items ?? []).map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        {x.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {templates.isError ? (
            <p role="alert" className="text-xs text-destructive">
              {t.optionsError}
            </p>
          ) : null}
          <FormField label={t.organization} required error={errors.organizationId}>
            <Controller
              control={form.control}
              name="organizationId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(v) => {
                    field.onChange(v);
                    form.setValue('branchId', NONE);
                    form.setValue('auditorUserId', NONE);
                  }}
                >
                  {trigger(t.organization, t.chooseOrganization)}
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
          <FormField label={t.branch}>
            <Controller
              control={form.control}
              name="branchId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={!organizationId}
                >
                  {trigger(t.branch, t.anyBranch)}
                  <SelectContent>
                    <SelectItem value={NONE}>{t.anyBranch}</SelectItem>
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
          <FormField label={t.due} required error={errors.dueOn}>
            <ControlledDateField control={form.control} name="dueOn" min={todayInAlmaty()} />
          </FormField>
          <FormField label={t.auditor}>
            <Controller
              control={form.control}
              name="auditorUserId"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={!organizationId}
                >
                  {trigger(t.auditor, t.anyAuditor)}
                  <SelectContent>
                    <SelectItem value={NONE}>{t.anyAuditor}</SelectItem>
                    {(auditors.data ?? []).map((a) => (
                      <SelectItem key={a.userId} value={a.userId}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="assignment-submit">
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Назначения проверок со сроком и аудитором (ТЗ 2.5.11): список, фильтры, просрочка, отзыв. */
export function AuditAssignmentsPanel({ filters }: { filters: ListFilters }) {
  const t = useMessages().fg.assignments;
  const { can } = useAuth();
  const qc = useQueryClient();
  const canManage = can(PERMISSIONS.AUDITS_MANAGE);
  const [creating, setCreating] = useState(false);
  const status = filters.get('astatus');
  const overdue = filters.get('overdue') === '1';
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [...KEY, { status, overdue, page, pageSize }],
    queryFn: () =>
      checklistsApi.listAuditAssignments({
        ...(status ? { status: status as AuditAssignmentStatus } : {}),
        ...(overdue ? { overdue: true } : {}),
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => checklistsApi.revokeAuditAssignment(id),
    onSuccess: async () => {
      toast.success(t.revoked);
      await qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.createFailed)),
  });
  const columns = useMemo<DataTableColumn<AuditAssignmentView>[]>(
    () => [
      {
        id: 'template',
        header: t.template,
        cell: ({ row }) => (
          <span className="font-semibold break-words">{row.original.templateTitle}</span>
        ),
      },
      {
        id: 'org',
        header: t.organization,
        cell: ({ row }) => (
          <span className="min-w-32 break-words">
            {row.original.organizationName}
            {row.original.branchName ? ` · ${row.original.branchName}` : ''}
          </span>
        ),
      },
      {
        id: 'due',
        header: t.due,
        cell: ({ row }) => (
          <span
            className={cn(
              'flex flex-wrap items-center gap-1.5 whitespace-nowrap',
              row.original.overdue && 'font-semibold text-red-900',
            )}
          >
            {formatDate(row.original.dueOn)}
            {row.original.overdue ? <StatusBadge label={t.overdue} tone="danger" /> : null}
          </span>
        ),
      },
      {
        id: 'auditor',
        header: t.auditor,
        cell: ({ row }) => row.original.auditor?.fullName ?? t.noAuditor,
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <StatusBadge
            label={t.statuses[row.original.status] ?? row.original.status}
            tone={STATUS_TONE[row.original.status]}
          />
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.title}</span>,
        cell: ({ row }) => {
          const a = row.original;
          return (
            <span className="flex flex-wrap items-center justify-end gap-1">
              {a.completedRunId ? (
                <Button asChild variant="ghost" size="sm">
                  <Link to={`/checklists/audits/${a.completedRunId}`}>{t.openRun}</Link>
                </Button>
              ) : null}
              {canManage && a.status === 'PENDING' ? (
                <ConfirmDialog
                  destructive
                  title={t.revokeTitle}
                  description={t.revokeText}
                  confirmLabel={t.revoke}
                  onConfirm={async () => {
                    try {
                      await revoke.mutateAsync(a.id);
                    } catch {
                      // сообщение показано уведомлением
                    }
                  }}
                  trigger={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={t.revokeLabel(a.templateTitle)}
                    >
                      <Undo2 aria-hidden />
                      {t.revoke}
                    </Button>
                  }
                />
              ) : null}
            </span>
          );
        },
      },
    ],
    [t, canManage, revoke],
  );
  const data = query.data;
  // Просроченные первыми, затем по сроку (без срока — в конце); сортировка в пределах загруженной страницы.
  const items = useMemo(
    () =>
      data
        ? [...data.items].sort(
            (a, b) =>
              Number(b.overdue) - Number(a.overdue) ||
              (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31'),
          )
        : undefined,
    [data],
  );
  return (
    <div className="space-y-4" data-testid="audit-assignments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t.title}</h2>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreating(true)}
            data-testid="assignment-create"
          >
            <Plus aria-hidden />
            {t.create}
          </Button>
        ) : null}
      </div>
      {data && data.overdueTotal > 0 ? (
        <p
          role="status"
          className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm font-medium text-red-900"
          data-testid="assignments-overdue-total"
        >
          {t.overdueTotal(data.overdueTotal)}
        </p>
      ) : null}
      <FilterBar
        hasActiveFilters={Boolean(status || overdue)}
        onReset={() => filters.set({ astatus: undefined, overdue: undefined })}
      >
        <FilterSelect
          label={t.status}
          value={status || ALL_VALUE}
          onChange={(v) => filters.set({ astatus: v })}
          options={[
            { value: ALL_VALUE, label: t.allStatuses },
            ...(['PENDING', 'COMPLETED', 'REVOKED'] as const).map((s) => ({
              value: s,
              label: t.statuses[s] ?? s,
            })),
          ]}
        />
        <Button
          type="button"
          variant={overdue ? 'default' : 'outline'}
          aria-pressed={overdue}
          className="h-12 rounded-xl"
          onClick={() => filters.set({ overdue: overdue ? undefined : '1' })}
          data-testid="assignments-overdue-filter"
        >
          {t.overdueOnly}
        </Button>
      </FilterBar>
      <DataTable
        columns={columns}
        data={items}
        rowClassName={(r) => (r.overdue ? 'bg-red-50/70 hover:bg-red-50' : undefined)}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.title}
      />
      {data ? (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={data.meta.total}
          onPageChange={(p) => filters.set({ page: String(p) })}
          onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: '1' })}
        />
      ) : null}
      {creating ? <CreateAssignmentDialog onOpenChange={setCreating} /> : null}
    </div>
  );
}
