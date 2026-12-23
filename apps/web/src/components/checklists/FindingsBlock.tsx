import { zodResolver } from '@hookform/resolvers/zod';
import {
  FINDING_SEVERITIES,
  PERMISSIONS,
  FINDING_SEVERITY_LABELS,
  MAX_UPLOAD_BYTES,
  type FindingSeverity,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Pencil, Plus, RefreshCcw, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useAuth } from '@/shared/auth/auth-context';
import { Controller, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormField } from '@/components/common/FormField';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi, type RunFileView, type RunFindingView } from '@/shared/api/checklists-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys, FINDING_STATUS_TONE, SEVERITY_TONE } from './checklist-utils';
import { FindingStatusDialog } from './FindingStatusDialog';
import { RunFileThumb } from './RunFileBits';

interface FindingFormValues {
  severity: FindingSeverity | '';
  description: string;
}

/** Форма замечания: серьёзность и описание обязательны (ТЗ 2.5.12). */
function FindingForm({
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  initial?: { severity: FindingSeverity; description: string };
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (v: { severity: FindingSeverity; description: string }) => void;
  onCancel: () => void;
}) {
  const t = useMessages().cl.findings;
  const schema = z.object({
    severity: z.enum(FINDING_SEVERITIES, { error: t.severityRequired }),
    description: z.string().trim().min(1, t.descriptionRequired).max(4000, t.descriptionTooLong),
  });
  const form = useForm<FindingFormValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { severity: initial?.severity ?? '', description: initial?.description ?? '' },
  });
  const { errors } = form.formState;
  return (
    <form
      className="space-y-3 rounded-lg border bg-muted/30 p-3"
      onSubmit={form.handleSubmit((v) =>
        onSubmit({ severity: v.severity as FindingSeverity, description: v.description.trim() }),
      )}
      noValidate
    >
      <FormField label={t.severity} required error={errors.severity}>
        <Controller
          control={form.control}
          name="severity"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger className="w-full sm:w-64" aria-label={t.severity}>
                <SelectValue placeholder={t.severityPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {FINDING_SEVERITIES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {FINDING_SEVERITY_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </FormField>
      <FormField label={t.description} required error={errors.description}>
        <Textarea rows={3} maxLength={4000} {...form.register('description')} />
      </FormField>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(error, t.saveError)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending} className="h-10">
          {pending ? t.saving : submitLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={pending}
          className="h-10"
        >
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

function FindingCard({
  runId,
  finding,
  files,
  canEdit,
  completed,
}: {
  runId: string;
  finding: RunFindingView;
  files: RunFileView[];
  canEdit: boolean;
  completed: boolean;
}) {
  const t = useMessages().cl.findings;
  const qc = useQueryClient();
  const { can } = useAuth();
  const [statusOpen, setStatusOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: checklistKeys.run('AUDIT', runId) });
  const update = useMutation({
    mutationFn: (v: { severity: FindingSeverity; description: string }) =>
      checklistsApi.updateFinding(runId, finding.id, v),
    onSuccess: async () => {
      await refresh();
      setEditing(false);
    },
  });
  const remove = useMutation({
    mutationFn: () => checklistsApi.removeFinding(runId, finding.id),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: (file: File) =>
      checklistsApi.uploadFile('AUDIT', runId, { file, kind: 'ATTACHMENT', findingId: finding.id }),
    onSuccess: refresh,
  });
  const removeFile = useMutation({
    mutationFn: (fileId: string) => checklistsApi.removeFile('AUDIT', runId, fileId),
    onSuccess: refresh,
  });

  function pick(file: File | undefined) {
    setFileError(null);
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) return setFileError(t.fileTooBig);
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf')
      return setFileError(t.fileType);
    upload.mutate(file);
  }

  if (editing) {
    return (
      <FindingForm
        initial={{ severity: finding.severity, description: finding.description }}
        submitLabel={t.save}
        pending={update.isPending}
        error={update.error}
        onSubmit={(v) => update.mutate(v)}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3" data-testid="finding">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge label={finding.severityLabel} tone={SEVERITY_TONE[finding.severity]} />
        <StatusBadge label={t.status[finding.status]} tone={FINDING_STATUS_TONE[finding.status]} />
        <span className="text-xs text-muted-foreground">{formatDateTime(finding.createdAt)}</span>
      </div>
      <p className="text-sm break-words whitespace-pre-wrap">{finding.description}</p>
      {finding.task ? (
        <p className="text-sm">
          {t.task}:{' '}
          <Link
            to={`/tasks/${finding.task.id}`}
            className="font-medium text-primary hover:underline"
            data-testid="finding-task-link"
          >
            {finding.task.number}
          </Link>
        </p>
      ) : null}
      {finding.resolutionComment ? (
        <p className="text-sm text-muted-foreground">{finding.resolutionComment}</p>
      ) : null}
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t.evidence}>
          {files.map((f) => (
            <RunFileThumb
              key={f.id}
              kind="AUDIT"
              runId={runId}
              file={f}
              {...(canEdit
                ? { onRemove: () => removeFile.mutate(f.id), removing: removeFile.isPending }
                : {})}
            />
          ))}
        </ul>
      ) : null}
      {completed && can(PERMISSIONS.AUDITS_MANAGE) ? (
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={() => setStatusOpen(true)}
          data-testid="finding-status-change"
        >
          <RefreshCcw aria-hidden />
          {t.changeStatus}
        </Button>
      ) : null}
      {statusOpen ? <FindingStatusDialog finding={finding} onOpenChange={setStatusOpen} /> : null}
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={() => input.current?.click()}
            disabled={upload.isPending || files.length >= 10}
          >
            <ImagePlus aria-hidden />
            {upload.isPending ? t.uploading : t.addEvidence}
          </Button>
          <input
            ref={input}
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            tabIndex={-1}
            aria-label={t.evidenceInput}
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button type="button" variant="outline" className="h-10" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t.edit}
          </Button>
          <ConfirmDialog
            destructive
            title={t.removeTitle}
            description={t.removeText}
            confirmLabel={t.remove}
            onConfirm={() => remove.mutateAsync()}
            trigger={
              <Button type="button" variant="outline" className="h-10 text-destructive">
                <Trash2 aria-hidden />
                {t.remove}
              </Button>
            }
          />
        </div>
      ) : null}
      {fileError || upload.error || removeFile.error || remove.error ? (
        <p role="alert" className="text-sm text-destructive">
          {fileError ??
            actionErrorMessage(upload.error ?? removeFile.error ?? remove.error, t.saveError)}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Замечания аудита (к пункту или общие). Редактирование — пока аудит идёт и пользователь — аудитор;
 * после завершения показываются статус исправления и ссылка на задачу.
 */
export function FindingsBlock({
  runId,
  itemId,
  findings,
  files,
  canEdit,
  completed = false,
}: {
  runId: string;
  /** null — общие замечания (без пункта). */
  itemId: string | null;
  findings: RunFindingView[];
  files: RunFileView[];
  canEdit: boolean;
  completed?: boolean;
}) {
  const t = useMessages().cl.findings;
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const create = useMutation({
    mutationFn: (v: { severity: FindingSeverity; description: string }) =>
      checklistsApi.createFinding(runId, { ...v, ...(itemId ? { itemId } : {}) }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.run('AUDIT', runId) });
      setAdding(false);
    },
  });
  const mine = findings.filter((f) => (f.itemId ?? null) === itemId);
  const showForm = adding;
  return (
    <div className="space-y-2">
      {mine.length > 0 ? (
        <ul className="space-y-2" aria-label={t.listLabel}>
          {mine.map((f) => (
            <FindingCard
              key={f.id}
              runId={runId}
              finding={f}
              files={files.filter((x) => x.findingId === f.id)}
              canEdit={canEdit}
              completed={completed}
            />
          ))}
        </ul>
      ) : null}
      {canEdit ? (
        showForm ? (
          <FindingForm
            submitLabel={t.create}
            pending={create.isPending}
            error={create.error}
            onSubmit={(v) => create.mutate(v)}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <Button type="button" variant="outline" className="h-10" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t.add}
          </Button>
        )
      ) : null}
    </div>
  );
}
