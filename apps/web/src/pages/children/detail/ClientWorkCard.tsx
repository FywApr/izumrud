import { DateField } from '@/components/common/DateField';
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  RISK_REASON_LABELS,
  WORK_STATUS_LABELS,
  type ChildClientWorkView,
  type ChildDetail,
  type ContactType,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartHandshake, Phone, UserCog } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/common/StatusBadge';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { WorkStatusChip } from '@/components/care/WorkStatusChip';
import { clientWorkApi, tasksApi, workStatusesApi } from '@/shared/api/care-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { PanelCard } from './ChildSidePanel';
import { useClientWork } from './use-client-work';

function useApply(childId: string) {
  const queryClient = useQueryClient();
  return (view: ChildClientWorkView) => {
    queryClient.setQueryData(['children', childId, 'client-work'], view);
    void queryClient.invalidateQueries({ queryKey: ['children', childId, 'history'] });
  };
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function AssignDialog({ child, onClose }: { child: ChildDetail; onClose: () => void }) {
  const m = useMessages().care;
  const apply = useApply(child.id);
  const [branchId, setBranchId] = useState(child.branches[0]?.id ?? '');
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const candidates = useQuery({
    queryKey: ['responsible-candidates', child.id, branchId],
    queryFn: () => clientWorkApi.candidates(child.id, branchId),
    enabled: Boolean(branchId),
  });
  const mutation = useMutation({
    mutationFn: () =>
      clientWorkApi.assign(child.id, {
        branchId,
        userId,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (view) => {
      apply(view);
      toast.success(m.work.assigned);
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.work.assignTitle}</DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Филиал">
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger className="w-full" aria-label="Филиал">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {child.branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.work.responsible}>
            <Select value={userId} onValueChange={setUserId}>
              <SelectTrigger className="w-full" aria-label={m.work.responsible}>
                <SelectValue placeholder={m.work.taskPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {(candidates.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.common.reason} htmlFor="assign-reason">
            <Input
              id="assign-reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button disabled={!userId || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.work.assign}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function fieldError(error: ApiError | null, field: string): string | undefined {
  return error?.details?.find((d) => d.field === field)?.messages[0];
}

function WorkStatusDialog({ child, onClose }: { child: ChildDetail; onClose: () => void }) {
  const m = useMessages().care;
  const apply = useApply(child.id);
  const [statusId, setStatusId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [commentTouched, setCommentTouched] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const definitions = useQuery({
    queryKey: ['work-statuses', 'active'],
    queryFn: () => workStatusesApi.list(false),
  });
  const tasks = useQuery({
    queryKey: ['tasks', { childId: child.id }],
    queryFn: () => tasksApi.list({ childId: child.id, pageSize: 50 }),
  });
  const definition = (definitions.data ?? []).find((d) => d.id === statusId);
  const reasonMissing = Boolean(definition?.reasonRequired && !reason.trim());
  const commentMissing = Boolean(definition?.commentRequired && !comment.trim());
  const mutation = useMutation({
    mutationFn: () =>
      clientWorkApi.setWorkStatus(child.id, {
        statusId,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        ...(taskId ? { taskId } : {}),
      }),
    onSuccess: (view) => {
      apply(view);
      toast.success(m.work.saved);
      onClose();
    },
    onError: (e) => {
      const apiError = toApiError(e);
      if (apiError.details?.length) setError(apiError);
      else toast.error(apiError.message);
    },
  });
  const reasonError =
    reasonMissing && reasonTouched ? m.tasks.fieldRequired : fieldError(error, 'reason');
  const commentError =
    commentMissing && commentTouched ? m.tasks.fieldRequired : fieldError(error, 'comment');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.work.workStatus}</DialogTitle>
          <DialogDescription>{m.work.workStatusHint}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          {definitions.isLoading ? <p role="status">{m.common.loading}</p> : null}
          {definitions.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {m.work.statusLoadError}{' '}
              <Button
                variant="link"
                className="h-auto p-0"
                onClick={() => void definitions.refetch()}
              >
                Повторить
              </Button>
            </p>
          ) : null}
          {definitions.data && definitions.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.work.statusEmptyDict}</p>
          ) : null}
          <Field label={m.work.workStatus}>
            <Select
              value={statusId}
              onValueChange={(v) => {
                setStatusId(v);
                setError(null);
              }}
            >
              <SelectTrigger className="w-full" aria-label={m.work.workStatus}>
                <SelectValue placeholder={m.work.statusPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {(definitions.data ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    <WorkStatusChip status={d} className="border-0 bg-transparent p-0" />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.work.task} hint={m.work.taskHint}>
            <Select value={taskId} onValueChange={setTaskId}>
              <SelectTrigger className="w-full" aria-label={m.work.task}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(tasks.data?.items ?? []).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.number} · {t.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="space-y-1.5">
            <Label htmlFor="work-reason">
              {m.work.statusReason}
              {definition?.reasonRequired ? (
                <span className="text-destructive" aria-hidden>
                  {' '}
                  *
                </span>
              ) : null}
            </Label>
            <Input
              id="work-reason"
              maxLength={500}
              value={reason}
              required={definition?.reasonRequired}
              aria-invalid={Boolean(reasonError)}
              onBlur={() => setReasonTouched(true)}
              aria-describedby={reasonError ? 'work-reason-error' : undefined}
              onChange={(e) => setReason(e.target.value)}
            />
            {reasonError ? (
              <p id="work-reason-error" role="alert" className="text-xs text-destructive">
                {reasonError}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="work-comment">
              {m.work.statusComment}
              {definition?.commentRequired ? (
                <span className="text-destructive" aria-hidden>
                  {' '}
                  *
                </span>
              ) : null}
            </Label>
            <Textarea
              id="work-comment"
              rows={2}
              maxLength={1000}
              value={comment}
              required={definition?.commentRequired}
              aria-invalid={Boolean(commentError)}
              onBlur={() => setCommentTouched(true)}
              aria-describedby={commentError ? 'work-comment-error' : undefined}
              onChange={(e) => setComment(e.target.value)}
            />
            {commentError ? (
              <p id="work-comment-error" role="alert" className="text-xs text-destructive">
                {commentError}
              </p>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!statusId || reasonMissing || commentMissing || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ContactDialog({ child, onClose }: { child: ChildDetail; onClose: () => void }) {
  const m = useMessages().care;
  const apply = useApply(child.id);
  const [type, setType] = useState<ContactType>('CALL');
  const [result, setResult] = useState('');
  const [comment, setComment] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextActionAt, setNextActionAt] = useState('');
  const mutation = useMutation({
    mutationFn: () =>
      clientWorkApi.addContact(child.id, {
        type,
        contactedAt: new Date().toISOString(),
        result: result.trim(),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        ...(nextAction.trim() ? { nextAction: nextAction.trim() } : {}),
        ...(nextActionAt ? { nextActionAt } : {}),
      }),
    onSuccess: (view) => {
      apply(view);
      toast.success(m.work.saved);
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.work.contactTitle}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={m.work.contactType}>
            <Select value={type} onValueChange={(v) => setType(v as ContactType)}>
              <SelectTrigger className="w-full" aria-label={m.work.contactType}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONTACT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {CONTACT_TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.work.nextActionAt} htmlFor="contact-next-at">
            <DateField
              invalidValue="raw"
              clearable
              id="contact-next-at"
              value={nextActionAt}
              onChange={setNextActionAt}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label={m.work.result} htmlFor="contact-result">
              <Input
                id="contact-result"
                maxLength={500}
                value={result}
                onChange={(e) => setResult(e.target.value)}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label={m.work.nextAction} htmlFor="contact-next">
              <Input
                id="contact-next"
                maxLength={500}
                value={nextAction}
                onChange={(e) => setNextAction(e.target.value)}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label={m.common.comment} htmlFor="contact-comment">
              <Textarea
                id="contact-comment"
                rows={2}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button disabled={!result.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Подготовка «Моей базы» (ТЗ 2.4.2) в карточке ребёнка: ответственный администратор по
 * филиалу, рабочий статус (не меняет статус ребёнка), причины риска из фактических данных,
 * история контактов. Полное рабочее место — отдельный этап.
 */
export function ClientWorkCard({ child }: { child: ChildDetail }) {
  const m = useMessages().care;
  const work = useClientWork(child.id);
  const [dialog, setDialog] = useState<'assign' | 'status' | 'contact' | null>(null);
  const view = work.data;
  if (!view) return null;
  // Допуск — отдельное предупреждение, а не причина риска (Замечания 30.11, 1.7).
  const riskReasons = view.risk.reasons.filter((r) => r.reason !== 'NO_MEDICAL_CLEARANCE');
  return (
    <PanelCard icon={HeartHandshake} title={m.work.title}>
      <div className="space-y-4 text-sm" data-testid="client-work">
        <section>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-medium">{m.work.responsible}</span>
            {view.abilities.assignResponsible ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog('assign')}>
                <UserCog aria-hidden />
                {m.work.assign}
              </Button>
            ) : null}
          </div>
          {view.responsible.length === 0 ? (
            <p className="text-muted-foreground">{m.work.noResponsible}</p>
          ) : (
            <ul className="space-y-0.5">
              {view.responsible.map((r) => (
                <li key={r.id}>
                  {r.user.fullName}{' '}
                  <span className="text-xs text-muted-foreground">· {r.branch.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-medium">{m.work.workStatus}</span>
            {view.abilities.manage ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog('status')}>
                {m.work.setStatus}
              </Button>
            ) : null}
          </div>
          {view.workStatus ? (
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-2">
                <WorkStatusChip status={view.workStatus.definition} />
                {view.workStatus.task ? (
                  <Link
                    className="text-xs text-primary hover:underline"
                    to={`/tasks/${view.workStatus.task.id}`}
                  >
                    {view.workStatus.task.number}
                  </Link>
                ) : null}
              </p>
              {view.workStatus.reason ? (
                <p className="text-xs text-muted-foreground">
                  {m.work.statusReason}: {view.workStatus.reason}
                </p>
              ) : null}
              {view.workStatus.comment ? (
                <p className="text-xs break-words text-muted-foreground">
                  {m.work.statusComment}: {view.workStatus.comment}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">{m.work.noStatus}</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{m.work.workStatusHint}</p>
          {view.workStatusHistory.length > 0 ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                {m.work.statusHistory} ({view.workStatusHistory.length})
              </summary>
              <ul className="mt-2 space-y-2" data-testid="work-status-history">
                {view.workStatusHistory.map((h) => (
                  <li key={h.id} className="min-w-0 text-xs">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <WorkStatusChip status={h.definition} />
                      {h.status ? (
                        <span className="text-muted-foreground">
                          {m.work.legacy}: {WORK_STATUS_LABELS[h.status]}
                        </span>
                      ) : null}
                    </span>
                    <span className="block text-muted-foreground">
                      {formatDateTime(h.createdAt)} · {h.setBy?.fullName ?? '—'}
                    </span>
                    {h.reason ? (
                      <span className="block break-words">
                        {m.work.statusReason}: {h.reason}
                      </span>
                    ) : null}
                    {h.comment ? (
                      <span className="block break-words">
                        {m.work.statusComment}: {h.comment}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
        <section>
          <p className="mb-1 font-medium">{m.work.risk}</p>
          {riskReasons.length === 0 ? (
            <p className="text-muted-foreground">{m.work.noRisk}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5" data-testid="risk-reasons">
              {riskReasons.map((r) => (
                <StatusBadge
                  key={r.reason}
                  tone="danger"
                  label={`${RISK_REASON_LABELS[r.reason]}${r.detail ? `: ${r.detail}` : ''}`}
                />
              ))}
            </div>
          )}
          {view.risk.disabled.length ? (
            <div className="mt-1.5 text-xs text-muted-foreground" data-testid="risk-disabled">
              <p className="font-medium">{m.work.riskDisabledTitle}</p>
              <ul className="mt-0.5 space-y-0.5">
                {view.risk.disabled.map((d) => (
                  <li key={d.reason}>
                    {RISK_REASON_LABELS[d.reason]}:{' '}
                    <span title={d.message}>{m.work.thresholdNotSet}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {view.risk.notConnected.length ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {m.work.notConnected}:{' '}
              {view.risk.notConnected
                .map((r) => RISK_REASON_LABELS[r.reason].toLowerCase())
                .join(', ')}
            </p>
          ) : null}
          <p className="mt-1 text-xs text-muted-foreground">{m.work.riskMedicalNote}</p>
        </section>
        <section>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-medium">{m.work.contacts}</span>
            {view.abilities.manage ? (
              <Button size="sm" variant="ghost" onClick={() => setDialog('contact')}>
                <Phone aria-hidden />
                {m.work.addContact}
              </Button>
            ) : null}
          </div>
          {view.contacts.length === 0 ? (
            <p className="text-muted-foreground">{m.work.noContacts}</p>
          ) : (
            <ul className="space-y-1.5">
              {view.contacts.slice(0, 4).map((c) => (
                <li key={c.id}>
                  <span className="font-medium">{CONTACT_TYPE_LABELS[c.type]}</span> · {c.result}
                  <span className="block text-xs text-muted-foreground">
                    {formatDateTime(c.contactedAt)} · {c.admin?.fullName ?? '—'}
                    {c.nextAction
                      ? ` · ${c.nextAction}${c.nextActionAt ? ` (${formatDate(c.nextActionAt, { timeZone: 'UTC' })})` : ''}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {dialog === 'assign' ? <AssignDialog child={child} onClose={() => setDialog(null)} /> : null}
      {dialog === 'status' ? (
        <WorkStatusDialog child={child} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'contact' ? (
        <ContactDialog child={child} onClose={() => setDialog(null)} />
      ) : null}
    </PanelCard>
  );
}
