import {
  EMPLOYEE_ABSENCE_KINDS,
  type EmployeeAbsenceKind,
  type EmployeeAbsenceStatus,
  type EmployeeAbsenceView,
  type EmployeeDetailView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Paperclip, Plane, Plus, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { saveBlob } from '@/shared/lib/files';
import { FieldSelect } from '../FieldSelect';
import { TabError } from './shared';
import { UTC } from './constants';

const TONES: Record<EmployeeAbsenceStatus, StatusTone> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

function CreateDialog({
  employeeId,
  onOpenChange,
}: {
  employeeId: string;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.absences;
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<EmployeeAbsenceKind>('VACATION');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [basis, setBasis] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const datesInvalid = Boolean(dateFrom && dateTo && dateTo < dateFrom);
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.createAbsence(employeeId, {
        kind,
        dateFrom,
        dateTo,
        basis: basis.trim() || undefined,
        comment: comment.trim() || undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(t.created);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.add}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t.kind} className="sm:col-span-2">
            <FieldSelect
              value={kind}
              onChange={(v) => setKind(v as EmployeeAbsenceKind)}
              options={EMPLOYEE_ABSENCE_KINDS.map((k) => ({
                value: k,
                label: m.emp.absenceKind[k],
              }))}
            />
          </FormField>
          <FormField label={t.dateFrom} required>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </FormField>
          <FormField label={t.dateTo} required error={datesInvalid ? t.datesInvalid : undefined}>
            <Input
              type="date"
              min={dateFrom}
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </FormField>
          <FormField label={t.basis} className="sm:col-span-2">
            <Input maxLength={500} value={basis} onChange={(e) => setBasis(e.target.value)} />
          </FormField>
          <FormField label={t.comment} className="sm:col-span-2">
            <Textarea
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </FormField>
        </div>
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
            disabled={!dateFrom || !dateTo || datesInvalid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {t.add}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({
  onSubmit,
  onOpenChange,
  pending,
}: {
  onSubmit: (comment: string) => void;
  onOpenChange: (o: boolean) => void;
  pending: boolean;
}) {
  const m = useMessages();
  const t = m.emp.absences;
  const [comment, setComment] = useState('');
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.reject}</DialogTitle>
        </DialogHeader>
        <FormField label={t.rejectReason} required>
          <Textarea
            rows={3}
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </FormField>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!comment.trim() || pending}
            onClick={() => onSubmit(comment.trim())}
          >
            {t.reject}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AbsenceItem({
  absence: a,
  employee,
}: {
  absence: EmployeeAbsenceView;
  employee: EmployeeDetailView;
}) {
  const m = useMessages().emp;
  const t = m.absences;
  const queryClient = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [rejecting, setRejecting] = useState(false);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['employees', employee.id, 'absences'] });
  const onError = (e: unknown) => toast.error(toApiError(e).message);
  const decide = useMutation({
    mutationFn: (v: { decision: 'APPROVED' | 'REJECTED'; comment?: string }) =>
      employeesApi.decideAbsence(employee.id, a.id, v),
    onSuccess: () => {
      toast.success(t.decided);
      setRejecting(false);
      refresh();
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: () => employeesApi.cancelAbsence(employee.id, a.id),
    onSuccess: () => {
      toast.success(t.cancelled);
      refresh();
    },
    onError,
  });
  const attach = useMutation({
    mutationFn: (f: File) => employeesApi.attachAbsenceDocument(employee.id, a.id, f),
    onSuccess: () => {
      toast.success(t.attached);
      refresh();
    },
    onError,
  });
  const download = useMutation({
    mutationFn: () => employeesApi.absenceDocumentBlob(employee.id, a.id),
    onSuccess: (blob) => saveBlob(blob, a.documentFileName ?? 'document'),
    onError,
  });
  const canManage = employee.abilities.manageAbsences;
  const pending = a.status === 'PENDING';
  const live = a.status === 'PENDING' || a.status === 'APPROVED';

  if (a.sensitiveHidden || a.dateFrom === null || a.dateTo === null) {
    // Больничный без права на медданные: ни дат, ни документа, ни действий.
    return (
      <li
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 p-3 text-sm"
        data-testid="absence-hidden"
      >
        <span className="font-medium">{t.hiddenTitle}</span>
        <StatusBadge label={m.absenceStatus[a.status]} tone={TONES[a.status]} />
      </li>
    );
  }
  return (
    <li className="rounded-xl border border-border/70 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {m.absenceKind[a.kind]} · {formatDate(a.dateFrom, UTC)} — {formatDate(a.dateTo, UTC)}
        </span>
        <StatusBadge label={m.absenceStatus[a.status]} tone={TONES[a.status]} />
      </div>
      {a.sensitiveHidden ? (
        <p className="mt-1 text-xs text-muted-foreground">{t.sensitiveHidden}</p>
      ) : (
        <>
          {a.basis ? (
            <p className="mt-1">
              {t.basis}: {a.basis}
            </p>
          ) : null}
          {a.comment ? <p className="mt-1">{a.comment}</p> : null}
        </>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        {t.document}: {a.hasDocument ? (a.documentFileName ?? '') : t.noDocument}
      </p>
      {a.decisions.length > 0 ? (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">{t.decisions}</summary>
          <ol className="mt-1 space-y-1">
            {a.decisions.map((d) => (
              <li key={d.id}>
                {formatDateTime(d.createdAt)} · {d.decidedBy?.name ?? '—'} ·{' '}
                {m.absenceStatus[d.toStatus]}
                {d.comment ? ` — ${d.comment}` : ''}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {a.hasDocument && !a.sensitiveHidden ? (
          <Button
            size="sm"
            variant="outline"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            <Download aria-hidden />
            {t.download}
          </Button>
        ) : null}
        {canManage && live ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={attach.isPending}
              onClick={() => file.current?.click()}
            >
              <Paperclip aria-hidden />
              {t.attach}
            </Button>
            <input
              ref={file}
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) attach.mutate(f);
                e.target.value = '';
              }}
            />
          </>
        ) : null}
        {canManage && pending ? (
          <>
            <Button
              size="sm"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ decision: 'APPROVED' })}
            >
              <Check aria-hidden />
              {t.approve}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
              <X aria-hidden />
              {t.reject}
            </Button>
          </>
        ) : null}
        {canManage && live ? (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="ghost">
                {t.cancel}
              </Button>
            }
            title={t.cancelTitle}
            description={t.cancelText}
            destructive
            onConfirm={() => cancel.mutateAsync()}
          />
        ) : null}
      </div>
      {rejecting ? (
        <RejectDialog
          pending={decide.isPending}
          onOpenChange={setRejecting}
          onSubmit={(comment) => decide.mutate({ decision: 'REJECTED', comment })}
        />
      ) : null}
    </li>
  );
}

/** Отпуска и отсутствия (ТЗ 2.3.2): список, регистрация, решение, отмена, документ. */
export function AbsencesTab({ employee }: { employee: EmployeeDetailView }) {
  const t = useMessages().emp.absences;
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: ['employees', employee.id, 'absences'],
    queryFn: () => employeesApi.absences(employee.id),
    enabled: employee.abilities.readAbsences,
  });
  if (!employee.abilities.readAbsences)
    return <EmptyState icon={Plane} title={t.title} description={t.noAccess} />;
  if (list.isLoading) return <LoadingSkeleton variant="table" />;
  if (list.error) return <TabError error={list.error} onRetry={() => void list.refetch()} />;
  const items = list.data ?? [];
  return (
    <PanelCard
      icon={Plane}
      title={t.title}
      action={
        employee.abilities.manageAbsences ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus aria-hidden />
            {t.add}
          </Button>
        ) : null
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <ul className="space-y-3">
          {items.map((a) => (
            <AbsenceItem key={a.id} absence={a} employee={employee} />
          ))}
        </ul>
      )}
      {open ? <CreateDialog employeeId={employee.id} onOpenChange={setOpen} /> : null}
    </PanelCard>
  );
}
