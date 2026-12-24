import { FileInput } from '@/components/common/FileInput';
import {
  ACCOUNTING_REQUEST_TYPE_LABELS,
  CHILD_DOCUMENT_TYPE_LABELS,
  REQUEST_FIELD_LABELS,
  TASK_ACTION_LABELS,
  TASK_ATTACHMENT_KINDS,
  TASK_ATTACHMENT_KIND_LABELS,
  TASK_KIND_LABELS,
  TASK_TRANSITIONS,
  type TaskAction,
  type TaskAttachmentKind,
  type TaskDetail,
  type TaskOperationHint,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, FileUp, Link2, MessageSquare, Paperclip } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { TaskStatusBadge } from '@/components/care/TaskList';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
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
import { Textarea } from '@/components/ui/textarea';
import { tasksApi } from '@/shared/api/care-api';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { saveBlob } from '@/shared/lib/files';
import { PanelCard } from '../children/detail/ChildSidePanel';

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

function useApply(id: string) {
  const queryClient = useQueryClient();
  return (task: TaskDetail) => {
    queryClient.setQueryData(['tasks', id], task);
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  };
}

function ActionDialog({
  task,
  action,
  onClose,
}: {
  task: TaskDetail;
  action: TaskAction;
  onClose: () => void;
}) {
  const m = useMessages().care;
  const apply = useApply(task.id);
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const isReject = action === 'reject';
  const required =
    isReject ||
    (TASK_TRANSITIONS[action].commentRequired && !(action === 'cancel' && task.status === 'DRAFT'));
  const mutation = useMutation({
    mutationFn: () => tasksApi.transition(task.id, action, comment.trim() || undefined),
    onSuccess: (updated) => {
      apply(updated);
      toast.success(m.tasks.actionDone);
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{TASK_ACTION_LABELS[action]}</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="task-action-comment">
            {isReject ? m.tasks.rejectReasonLabel : m.common.comment}
            {required ? <span className="text-destructive"> *</span> : null}
          </Label>
          <Textarea
            id="task-action-comment"
            rows={3}
            maxLength={2000}
            value={comment}
            required={required}
            aria-invalid={required && touched && !comment.trim()}
            aria-describedby={
              required && touched && !comment.trim() ? 'task-action-error' : undefined
            }
            onChange={(e) => {
              setComment(e.target.value);
              setTouched(true);
            }}
            onBlur={() => setTouched(true)}
          />
          {required && touched && !comment.trim() ? (
            <p id="task-action-error" role="alert" className="text-xs text-destructive">
              {isReject ? m.tasks.rejectReasonRequired : m.tasks.commentRequired}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={(required && !comment.trim()) || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {TASK_ACTION_LABELS[action]}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AttachDialog({ task, onClose }: { task: TaskDetail; onClose: () => void }) {
  const m = useMessages().care;
  const apply = useApply(task.id);
  const [kind, setKind] = useState<TaskAttachmentKind>('SUPPORTING_DOCUMENT');
  const [mode, setMode] = useState<'document' | 'file'>(task.child ? 'document' : 'file');
  const [documentId, setDocumentId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const docs = useQuery({
    queryKey: ['children', task.child?.id, 'documents'],
    queryFn: () => childrenApi.documents(task.child!.id),
    enabled: Boolean(task.child) && mode === 'document',
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: () =>
      mode === 'document'
        ? tasksApi.attachDocument(task.id, kind, documentId)
        : tasksApi.attachFile(task.id, kind, file as File),
    onSuccess: (updated) => {
      apply(updated);
      toast.success(m.tasks.attached);
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.tasks.attachments}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>{m.tasks.attachKind}</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as TaskAttachmentKind)}>
              <SelectTrigger className="w-full" aria-label={m.tasks.attachKind}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TASK_ATTACHMENT_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {TASK_ATTACHMENT_KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {task.child ? (
            <div className="flex gap-2">
              <Button
                variant={mode === 'document' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setMode('document')}
              >
                <Link2 aria-hidden />
                {m.tasks.linkDocument}
              </Button>
              <Button
                variant={mode === 'file' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setMode('file')}
              >
                <FileUp aria-hidden />
                {m.tasks.addFile}
              </Button>
            </div>
          ) : null}
          {mode === 'document' ? (
            <Select value={documentId} onValueChange={setDocumentId}>
              <SelectTrigger className="w-full" aria-label={m.tasks.linkDocument}>
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(docs.data?.items ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {CHILD_DOCUMENT_TYPE_LABELS[d.documentType]} · {d.title ?? d.fileName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <FileInput
              value={file}
              accept="application/pdf,image/jpeg,image/png"
              aria-label={m.tasks.addFile}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={(mode === 'document' ? !documentId : !file) || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <Paperclip aria-hidden />
            {m.tasks.attachments}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Ссылка на выполнение операции из запроса: вкладка «Финансы» ребёнка. Окна финансов не принимают
 * предзаполнение, поэтому параметры запроса передаются в URL (taskId закрывает запрос при проведении).
 */
function operationLink(hint: TaskOperationHint): string {
  const q = new URLSearchParams({ tab: 'finance', fromTask: hint.taskId, op: hint.operation });
  if (hint.adjustmentKind) q.set('kind', hint.adjustmentKind);
  if (hint.serviceId) q.set('serviceId', hint.serviceId);
  if (hint.periodFrom) q.set('periodFrom', hint.periodFrom);
  if (hint.periodTo) q.set('periodTo', hint.periodTo);
  if (hint.amount) q.set('amount', hint.amount);
  if (hint.paymentRef) q.set('paymentRef', hint.paymentRef);
  if (hint.debtRef) q.set('debtRef', hint.debtRef);
  return `/children/${hint.childId}?${q.toString()}`;
}

/** Карточка задачи / запроса в отдел учёта (ТЗ 2.1.29). */
export function TaskDetailPage() {
  const m = useMessages().care;
  const { id = '' } = useParams();
  const apply = useApply(id);
  const navigate = useNavigate();
  const [action, setAction] = useState<TaskAction | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [comment, setComment] = useState('');
  const task = useQuery<TaskDetail, ApiError>({
    queryKey: ['tasks', id],
    queryFn: () => tasksApi.get(id),
  });
  const commentMutation = useMutation({
    mutationFn: () => tasksApi.comment(id, comment.trim()),
    onSuccess: (updated) => {
      apply(updated);
      setComment('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  if (task.isLoading) return <LoadingSkeleton variant="page" />;
  if (task.error || !task.data)
    return (
      <ErrorState
        requestId={task.error?.requestId}
        onRetry={task.error?.status === 404 ? undefined : () => void task.refetch()}
      />
    );
  const t = task.data;
  const typeLabel = t.requestType
    ? ACCOUNTING_REQUEST_TYPE_LABELS[t.requestType]
    : TASK_KIND_LABELS[t.kind];

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${t.number} · ${typeLabel}`}
        description={t.title}
        actions={
          <div className="flex flex-wrap gap-2" data-testid="task-actions">
            {t.operationHint ? (
              <Button
                disabled={!t.operationHint.available}
                title={
                  t.operationHint.available
                    ? `${t.operationHint.label}. ${m.tasks.executeHint}`
                    : m.tasks.executeUnavailable
                }
                onClick={() => void navigate(operationLink(t.operationHint as TaskOperationHint))}
              >
                {m.tasks.executeFromRequest}
              </Button>
            ) : null}
            {t.actions.map((a) => (
              <Button
                key={a}
                variant={a === 'reject' || a === 'cancel' ? 'outline' : 'default'}
                onClick={() => setAction(a)}
              >
                {TASK_ACTION_LABELS[a]}
              </Button>
            ))}
          </div>
        }
      />
      <section className="surface p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <TaskStatusBadge status={t.status} />
          {t.isOverdue ? (
            <span className="text-sm font-medium text-rose-600">{m.tasks.overdueBadge}</span>
          ) : null}
          {t.isPaused ? <span className="text-sm text-amber-700">{m.tasks.paused}</span> : null}
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {t.child ? (
            <Item label="Ребёнок">
              <Link
                to={`/children/${t.child.id}?tab=tasks`}
                className="hover:text-primary hover:underline"
              >
                {t.child.fullName}
              </Link>
            </Item>
          ) : null}
          {t.branch ? (
            <Item label={m.tasks.branch}>{t.branch.name}</Item>
          ) : (
            <Item label={m.tasks.branch}>{m.tasks.organizationLevel}</Item>
          )}
          {t.kind === 'FRANCHISE' ? (
            <Item label={m.tasks.launchStage}>
              <Link
                to={`/franchise/${t.organizationId}?tab=launch`}
                className="hover:text-primary hover:underline"
              >
                {m.tasks.launchStageLink}
              </Link>
            </Item>
          ) : null}
          <Item label={m.tasks.author}>{t.author?.fullName ?? '—'}</Item>
          <Item label={m.tasks.assignee}>{t.assignee?.fullName ?? '—'}</Item>
          <Item label={m.tasks.due}>{t.dueAt ? formatDateTime(t.dueAt) : '—'}</Item>
          <Item label={m.tasks.basis}>{t.basis}</Item>
          {t.service ? (
            <Item label={m.tasks.service}>
              {t.child ? (
                <Link
                  to={`/children/${t.child.id}?tab=services`}
                  className="hover:text-primary hover:underline"
                >
                  {t.service.title}
                </Link>
              ) : (
                t.service.title
              )}
            </Item>
          ) : null}
          {t.periodFrom ? (
            <Item label={m.tasks.period}>
              {formatDate(t.periodFrom, { timeZone: 'UTC' })} —{' '}
              {formatDate(t.periodTo, { timeZone: 'UTC' })}
            </Item>
          ) : null}
          {t.amount ? <Item label={m.tasks.amount}>{formatMoney(t.amount)}</Item> : null}
          {t.paymentRef ? <Item label={m.tasks.paymentRef}>{t.paymentRef}</Item> : null}
          {t.debtRef ? <Item label={m.tasks.debtRef}>{t.debtRef}</Item> : null}
          {t.financialOperationRef ? (
            <Item label={m.tasks.operation}>{t.financialOperationRef}</Item>
          ) : null}
        </dl>
        {t.description ? <p className="mt-4 text-sm whitespace-pre-wrap">{t.description}</p> : null}
        {t.requiredFields.length ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {m.tasks.required}: {t.requiredFields.map((f) => REQUEST_FIELD_LABELS[f]).join(', ')}
          </p>
        ) : null}
        {t.financeDependency.message ? (
          <p
            className="mt-4 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800"
            role="note"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t.financeDependency.message}
          </p>
        ) : null}
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <PanelCard icon={MessageSquare} title={m.tasks.events}>
          <ol className="space-y-3" data-testid="task-events">
            {t.events.map((e) => (
              <li key={e.id} className="text-sm">
                <span className="font-medium">{e.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {e.actor?.fullName ?? '—'} · {formatDateTime(e.createdAt)}
                </span>
                {e.comment ? (
                  <p className="mt-1 rounded-lg bg-muted/50 px-3 py-2 whitespace-pre-wrap">
                    {e.comment}
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
          {t.canComment ? (
            <div className="mt-4 space-y-2">
              <Textarea
                aria-label={m.tasks.commentPlaceholder}
                placeholder={m.tasks.commentPlaceholder}
                rows={2}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <Button
                size="sm"
                disabled={!comment.trim() || commentMutation.isPending}
                onClick={() => commentMutation.mutate()}
              >
                {m.tasks.send}
              </Button>
            </div>
          ) : null}
        </PanelCard>
        <PanelCard
          icon={Paperclip}
          title={m.tasks.attachments}
          action={
            t.canAttach ? (
              <Button size="sm" variant="outline" onClick={() => setAttachOpen(true)}>
                {m.tasks.addAttachment}
              </Button>
            ) : null
          }
        >
          {t.attachments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.common.noData}</p>
          ) : (
            <ul className="space-y-2">
              {t.attachments.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{a.fileName}</span>
                    <span className="text-xs text-muted-foreground">
                      {TASK_ATTACHMENT_KIND_LABELS[a.kind]} · {a.addedBy?.fullName ?? '—'}
                    </span>
                  </span>
                  {!a.restricted ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`${m.common.download}: ${a.fileName}`}
                      onClick={async () => {
                        try {
                          saveBlob(await tasksApi.attachmentBlob(t.id, a.id), a.fileName);
                        } catch (error) {
                          toast.error(toApiError(error).message);
                        }
                      }}
                    >
                      <Download aria-hidden />
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">{m.tasks.restricted}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </PanelCard>
      </div>
      {action ? <ActionDialog task={t} action={action} onClose={() => setAction(null)} /> : null}
      {attachOpen ? <AttachDialog task={t} onClose={() => setAttachOpen(false)} /> : null}
    </div>
  );
}
