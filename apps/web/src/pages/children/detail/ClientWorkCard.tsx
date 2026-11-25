import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  RISK_REASON_LABELS,
  WORK_STATUSES,
  WORK_STATUS_LABELS,
  type ChildClientWorkView,
  type ChildDetail,
  type ContactType,
  type WorkStatus,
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
import { clientWorkApi, tasksApi } from '@/shared/api/care-api';
import { toApiError } from '@/shared/api/errors';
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
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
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
                <SelectValue placeholder="—" />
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

function WorkStatusDialog({ child, onClose }: { child: ChildDetail; onClose: () => void }) {
  const m = useMessages().care;
  const apply = useApply(child.id);
  const [status, setStatus] = useState<WorkStatus>('NEED_CONTACT');
  const [taskId, setTaskId] = useState('');
  const [comment, setComment] = useState('');
  const tasks = useQuery({
    queryKey: ['tasks', { childId: child.id }],
    queryFn: () => tasksApi.list({ childId: child.id, pageSize: 50 }),
  });
  const mutation = useMutation({
    mutationFn: () =>
      clientWorkApi.setWorkStatus(child.id, {
        status,
        ...(taskId ? { taskId } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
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
          <DialogTitle>{m.work.workStatus}</DialogTitle>
          <DialogDescription>{m.work.workStatusHint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={m.work.workStatus}>
            <Select value={status} onValueChange={(v) => setStatus(v as WorkStatus)}>
              <SelectTrigger className="w-full" aria-label={m.work.workStatus}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WORK_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {WORK_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.work.task}>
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
          <Field label={m.common.comment} htmlFor="work-comment">
            <Textarea
              id="work-comment"
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={(status === 'ACCOUNTING_REQUEST' && !taskId) || mutation.isPending}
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
            <Input
              id="contact-next-at"
              type="date"
              value={nextActionAt}
              onChange={(e) => setNextActionAt(e.target.value)}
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
            <p>
              <StatusBadge tone="info" label={WORK_STATUS_LABELS[view.workStatus.status]} />
              {view.workStatus.task ? (
                <Link
                  className="ml-2 text-xs text-primary hover:underline"
                  to={`/tasks/${view.workStatus.task.id}`}
                >
                  {view.workStatus.task.number}
                </Link>
              ) : null}
            </p>
          ) : (
            <p className="text-muted-foreground">—</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{m.work.workStatusHint}</p>
        </section>
        <section>
          <p className="mb-1 font-medium">{m.work.risk}</p>
          {view.risk.reasons.length === 0 ? (
            <p className="text-muted-foreground">{m.work.noRisk}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5" data-testid="risk-reasons">
              {view.risk.reasons.map((r) => (
                <StatusBadge
                  key={r.reason}
                  tone="danger"
                  label={`${RISK_REASON_LABELS[r.reason]}${r.detail ? `: ${r.detail}` : ''}`}
                />
              ))}
            </div>
          )}
          {view.risk.notConnected.length ? (
            <p className="mt-1 text-xs text-muted-foreground">
              {m.work.notConnected}:{' '}
              {view.risk.notConnected
                .map((r) => RISK_REASON_LABELS[r.reason].toLowerCase())
                .join(', ')}
            </p>
          ) : null}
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
