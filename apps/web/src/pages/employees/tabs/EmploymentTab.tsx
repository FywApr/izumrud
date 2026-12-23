import { DateField } from '@/components/common/DateField';
import type { EmployeeAssignmentView, EmployeeDetailView } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Briefcase, History, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { FieldSelect } from '../FieldSelect';
import { ManagerPicker, type PickedEmployee } from '../ManagerPicker';
import { useBranchOptions, useDepartmentOptions, usePositionOptions } from '../employee-queries';
import { InfoRow, TabError } from './shared';
import { UTC } from './constants';

function AssignmentDialog({
  employee,
  current,
  onOpenChange,
}: {
  employee: EmployeeDetailView;
  current: EmployeeAssignmentView | undefined;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.employment;
  const f = m.emp.form;
  const queryClient = useQueryClient();
  const branches = useBranchOptions(PERMISSIONS.EMPLOYEES_MANAGE);
  const departments = useDepartmentOptions('ACTIVE');
  const positions = usePositionOptions('ACTIVE');
  const [branchId, setBranchId] = useState(current?.branch.id ?? '');
  const [positionId, setPositionId] = useState(current?.position.id ?? '');
  const [departmentId, setDepartmentId] = useState(current?.department?.id ?? '');
  const [manager, setManager] = useState<PickedEmployee | null>(
    current?.manager ? { id: current.manager.id, label: current.manager.name } : null,
  );
  const [isPrimary, setIsPrimary] = useState(true);
  const [validFrom, setValidFrom] = useState(todayInAlmaty());
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const valid = Boolean(branchId && positionId && /^\d{4}-\d{2}-\d{2}$/.test(validFrom));
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.createAssignment(employee.id, {
        branchId,
        positionId,
        departmentId: departmentId || null,
        managerEmployeeId: manager?.id ?? null,
        isPrimary,
        validFrom,
        reason: reason.trim() || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(t.saved);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.assignTitle}</DialogTitle>
          <DialogDescription>{t.assignDescription}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={f.branch} required>
            <FieldSelect
              value={branchId}
              onChange={setBranchId}
              placeholder={f.placeholder}
              options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
            />
          </FormField>
          <FormField label={f.position} required>
            <FieldSelect
              value={positionId}
              onChange={setPositionId}
              placeholder={f.placeholder}
              options={(positions.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
            />
          </FormField>
          <FormField label={f.department}>
            <FieldSelect
              value={departmentId}
              onChange={setDepartmentId}
              emptyLabel={f.noDepartment}
              options={(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
            />
          </FormField>
          <FormField label={t.validFromLabel} required>
            <DateField clearable value={validFrom} onChange={setValidFrom} />
          </FormField>
          <div className="space-y-1.5 sm:col-span-2">
            <span className="text-sm leading-none font-medium">{f.manager}</span>
            <ManagerPicker
              value={manager}
              onChange={setManager}
              label={f.managerSearch}
              excludeId={employee.id}
            />
          </div>
          <FormField label={t.reasonLabel} className="sm:col-span-2">
            <Input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Checkbox
              id="assign-primary"
              checked={isPrimary}
              onCheckedChange={(v) => setIsPrimary(v === true)}
            />
            <Label htmlFor="assign-primary">{t.isPrimary}</Label>
          </div>
        </div>
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {m.common.cancel}
          </Button>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EndDialog({
  employeeId,
  assignment,
  onOpenChange,
}: {
  employeeId: string;
  assignment: EmployeeAssignmentView;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.employment;
  const queryClient = useQueryClient();
  const [validTo, setValidTo] = useState(todayInAlmaty());
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: () => employeesApi.endAssignment(employeeId, assignment.id, { validTo }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(t.ended);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.endTitle}</DialogTitle>
          <DialogDescription>
            {assignment.position.name} · {assignment.branch.name}
          </DialogDescription>
        </DialogHeader>
        <FormField label={t.endDate} required>
          <DateField
            clearable
            min={assignment.validFrom.slice(0, 10)}
            value={validTo}
            onChange={setValidTo}
          />
        </FormField>
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!validTo || validTo < assignment.validFrom.slice(0, 10) || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {t.end}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Трудовая информация: текущие назначения и неизменяемая история (ТЗ 2.3.1–2.3.2). */
export function EmploymentTab({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.employment;
  const [assignOpen, setAssignOpen] = useState(false);
  const [ending, setEnding] = useState<EmployeeAssignmentView | null>(null);
  const list = useQuery({
    queryKey: ['employees', employee.id, 'assignments'],
    queryFn: () => employeesApi.assignments(employee.id),
  });
  if (list.isLoading) return <LoadingSkeleton variant="table" />;
  if (list.error) return <TabError error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data ?? [];
  const open = items.filter((a) => !a.validTo);
  const history = items.filter((a) => a.validTo);
  const canManage = employee.abilities.manage && employee.status !== 'DISMISSED';
  const primary = open.find((a) => a.isPrimary) ?? open[0];

  const row = (a: EmployeeAssignmentView) => (
    <li key={a.id} className="rounded-xl border border-border/70 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{a.position.name}</span>
        <span className="flex items-center gap-2">
          <StatusBadge
            label={a.isPrimary ? t.primary : t.additional}
            tone={a.isPrimary ? 'success' : 'info'}
          />
          {canManage && !a.validTo && !a.isPrimary ? (
            <Button size="sm" variant="outline" onClick={() => setEnding(a)}>
              {t.end}
            </Button>
          ) : null}
        </span>
      </div>
      <dl className="mt-1">
        <InfoRow label={m.card.branch}>{a.branch.name}</InfoRow>
        <InfoRow label={m.card.department}>{a.department?.name ?? '—'}</InfoRow>
        <InfoRow label={m.card.manager}>{a.manager?.name ?? '—'}</InfoRow>
        <InfoRow label={t.validFrom}>
          {formatDate(a.validFrom, UTC)} — {a.validTo ? formatDate(a.validTo, UTC) : t.now}
        </InfoRow>
        {a.reason ? <InfoRow label={t.reason}>{a.reason}</InfoRow> : null}
      </dl>
    </li>
  );

  return (
    <div className="space-y-4">
      <PanelCard
        icon={Briefcase}
        title={t.current}
        action={
          canManage ? (
            <Button size="sm" onClick={() => setAssignOpen(true)}>
              <Plus aria-hidden />
              {t.assign}
            </Button>
          ) : null
        }
      >
        {open.length === 0 ? (
          <EmptyState title={t.empty} />
        ) : (
          <ul className="space-y-3">{open.map(row)}</ul>
        )}
      </PanelCard>
      <PanelCard icon={History} title={t.history}>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.empty}</p>
        ) : (
          <ul className="space-y-3">{history.map(row)}</ul>
        )}
      </PanelCard>
      {assignOpen ? (
        <AssignmentDialog employee={employee} current={primary} onOpenChange={setAssignOpen} />
      ) : null}
      {ending ? (
        <EndDialog
          employeeId={employee.id}
          assignment={ending}
          onOpenChange={() => setEnding(null)}
        />
      ) : null}
    </div>
  );
}
