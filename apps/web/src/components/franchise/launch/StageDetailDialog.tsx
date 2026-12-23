import {
  LAUNCH_STAGE_ACTIONS,
  LAUNCH_STAGE_LABELS,
  PERMISSIONS,
  type LaunchStageAction,
  type LaunchStageDetailView,
  type LaunchStageFileView,
  type LaunchStageView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ListPlus, Paperclip, Pencil } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatBytes, saveBlob } from '@/shared/lib/files';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { InfoRow } from '../FranchiseBits';
import { ActionError, StageStatusBadge } from './LaunchBits';
import { launchKeys } from './launch-utils';
import { StageEditDialog, StageTaskDialog, TransitionDialog } from './StageDialogs';

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 20 * 1024 * 1024;

/** Кнопки действий этапа — только из `actions`, выданных сервером. Переход выполняется в диалоге. */
export function StageActions({
  organizationId,
  stage,
}: {
  organizationId: string;
  stage: LaunchStageView;
}) {
  const t = useMessages().frl;
  const [action, setAction] = useState<LaunchStageAction | null>(null);
  const actions = LAUNCH_STAGE_ACTIONS.filter((a) => stage.actions.includes(a));
  if (actions.length === 0) return null;
  return (
    <>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={`${t.detail.actions}: ${stage.name}`}
      >
        {actions.map((a) => (
          <Button
            key={a}
            type="button"
            size="sm"
            variant={a === 'return' ? 'outline' : 'default'}
            onClick={() => setAction(a)}
            data-testid={`stage-action-${a}`}
          >
            {t.actions[a]}
          </Button>
        ))}
      </div>
      {action ? (
        <TransitionDialog
          organizationId={organizationId}
          stage={stage}
          action={action}
          onOpenChange={(o) => !o && setAction(null)}
        />
      ) : null}
    </>
  );
}

function FilesSection({
  organizationId,
  stage,
  canUpload,
}: {
  organizationId: string;
  stage: LaunchStageDetailView;
  canUpload: boolean;
}) {
  const t = useMessages().frl.detail;
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (f: File) => franchiseLaunchApi.uploadFile(stage.id, f),
    onSuccess: () => {
      toast.success(t.uploaded);
      void qc.invalidateQueries({ queryKey: launchKeys.stage(stage.id) });
      void qc.invalidateQueries({ queryKey: launchKeys.path(organizationId) });
    },
    onError: (e) => setError(e),
    onSettled: () => {
      if (input.current) input.current.value = '';
    },
  });
  const onPick = (f: File | undefined) => {
    setError(null);
    setMessage(null);
    if (!f) return;
    if (!FILE_TYPES.includes(f.type)) return setMessage(t.fileType);
    if (f.size > MAX_BYTES) return setMessage(t.fileTooLarge);
    upload.mutate(f);
  };
  const download = useMutation({
    mutationFn: async (f: LaunchStageFileView) =>
      saveBlob(await franchiseLaunchApi.downloadFile(stage.id, f.id), f.originalName),
    onError: (e) => setError(e),
  });
  return (
    <section className="space-y-2" aria-label={t.files}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t.files}</h3>
        {canUpload ? (
          <>
            <input
              ref={input}
              type="file"
              accept={FILE_TYPES.join(',')}
              className="sr-only"
              aria-label={t.fileUpload}
              data-testid="stage-file-input"
              tabIndex={-1}
              onChange={(e) => onPick(e.target.files?.[0])}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              <Paperclip aria-hidden />
              {upload.isPending ? t.fileUploading : t.fileUpload}
            </Button>
          </>
        ) : null}
      </div>
      {canUpload ? <p className="text-xs text-muted-foreground">{t.fileHint}</p> : null}
      {message ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {message}
        </p>
      ) : null}
      <ActionError error={error} fallback={t.fileFailed} organizationId={organizationId} />
      {stage.files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.filesEmpty}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {stage.files.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 text-sm break-words">
                {f.originalName}{' '}
                <span className="text-xs text-muted-foreground">
                  · {formatBytes(f.sizeBytes)} · {formatDateTime(f.createdAt)}
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={download.isPending}
                aria-label={t.fileDownloadLabel(f.originalName)}
                onClick={() => download.mutate(f)}
              >
                <Download aria-hidden />
                {t.fileDownload}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Этап: данные, действия, задачи (со ссылками на страницу задачи), файлы и история решений. */
export function StageDetailDialog({
  organizationId,
  stageId,
  onOpenChange,
}: {
  organizationId: string;
  stageId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().frl;
  const d = t.detail;
  const { can } = useAuth();
  const [edit, setEdit] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const query = useQuery({
    queryKey: launchKeys.stage(stageId),
    queryFn: () => franchiseLaunchApi.stage(stageId),
  });
  const s = query.data;
  const canManage = can(PERMISSIONS.FRANCHISE_LAUNCH_MANAGE) && s?.status !== 'COMPLETED';
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{s?.name ?? t.stages.label}</DialogTitle>
          <DialogDescription>
            {s ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                <StageStatusBadge status={s.status} />
                {s.mandatory ? t.stages.required : t.stages.optional}
              </span>
            ) : (
              t.stages.label
            )}
          </DialogDescription>
        </DialogHeader>
        {query.isLoading ? (
          <LoadingSkeleton variant="card" />
        ) : query.error || !s ? (
          <ErrorState
            error={query.error}
            title={d.loadError}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <div className="space-y-5">
            <section aria-label={d.info}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{d.info}</h3>
                {canManage ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEdit(true)}
                    data-testid="stage-edit"
                  >
                    <Pencil aria-hidden />
                    {d.edit}
                  </Button>
                ) : null}
              </div>
              <dl className="divide-y">
                <InfoRow label={t.stages.responsible}>
                  {s.responsibleName ?? t.stages.notAssigned}
                </InfoRow>
                <InfoRow label={t.stages.planned}>
                  {s.plannedDate
                    ? formatDate(s.plannedDate, { timeZone: 'UTC' })
                    : t.stages.notPlanned}
                </InfoRow>
              </dl>
              {s.code === 'LAUNCH' && s.blockedBy.length > 0 ? <BlockedNote stage={s} /> : null}
            </section>

            <section className="space-y-2" aria-label={d.actions}>
              <h3 className="text-sm font-semibold">{d.actions}</h3>
              {s.actions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {s.status === 'COMPLETED' ? d.stageDone : d.noActions}
                </p>
              ) : (
                <StageActions organizationId={organizationId} stage={s} />
              )}
            </section>

            <section className="space-y-2" aria-label={d.tasks}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{d.tasks}</h3>
                {canManage ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setTaskOpen(true)}
                    data-testid="stage-task-create"
                  >
                    <ListPlus aria-hidden />
                    {d.taskCreate}
                  </Button>
                ) : null}
              </div>
              {s.tasks.length === 0 ? (
                <p className="text-sm text-muted-foreground">{d.tasksEmpty}</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {s.tasks.map((task) => (
                    <li
                      key={task.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                    >
                      <Link
                        to={`/tasks/${task.id}`}
                        className="font-medium hover:text-primary hover:underline"
                        aria-label={d.taskOpen(task.number)}
                      >
                        {task.number} · {task.title}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {d.taskAssignee}: {task.assigneeName ?? '—'} · {d.taskDue}:{' '}
                        {task.dueAt ? formatDateTime(task.dueAt) : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <FilesSection organizationId={organizationId} stage={s} canUpload={canManage} />

            <section className="space-y-2" aria-label={d.history}>
              <h3 className="text-sm font-semibold">{d.history}</h3>
              {s.events.length === 0 ? (
                <p className="text-sm text-muted-foreground">{d.historyEmpty}</p>
              ) : (
                <ol className="divide-y rounded-lg border">
                  {s.events.map((e) => (
                    <li key={e.id} className="space-y-0.5 px-3 py-2 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium">{d.events[e.kind] ?? e.kind}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatDateTime(e.createdAt)} · {e.actorName ?? '—'}
                        </span>
                      </div>
                      {e.comment ? (
                        <p className="text-muted-foreground">
                          {d.historyComment}: {e.comment}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
        {edit && s ? (
          <StageEditDialog organizationId={organizationId} stage={s} onOpenChange={setEdit} />
        ) : null}
        {taskOpen && s ? (
          <StageTaskDialog organizationId={organizationId} stage={s} onOpenChange={setTaskOpen} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Причины недоступности «Запуска»: обязательные этапы, которые ещё не завершены. */
export function BlockedNote({ stage }: { stage: LaunchStageView }) {
  const t = useMessages().frl.stages;
  const names = stage.blockedBy.map((c) => LAUNCH_STAGE_LABELS[c] ?? c);
  return (
    <p
      role="status"
      className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      data-testid="launch-blocked"
    >
      {t.blockedText(names)}
    </p>
  );
}
