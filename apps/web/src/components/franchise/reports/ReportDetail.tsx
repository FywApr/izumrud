import { FileInput } from '@/components/common/FileInput';
import {
  FRANCHISE_REPORT_PERIODICITY_LABELS,
  PERMISSIONS,
  type FranchiseReportDetailView,
  type FranchiseReportEventView,
  type FranchiseReportFileView,
} from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { franchiseReportsApi } from '@/shared/api/franchise-reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { formatBytes, saveBlob } from '@/shared/lib/files';
import { InfoRow } from '../FranchiseBits';
import { actionErrorMessage } from '../franchise-utils';
import { ReportBadges } from './ReportBadges';
import { ResponsibleDialog, ReviewDecisionDialog } from './ReportDialogs';
import { useReportRefresh } from './use-report-refresh';
import { periodLabel, reportKeys } from './report-utils';

const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 20 * 1024 * 1024;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Timeline({ events }: { events: FranchiseReportEventView[] }) {
  const t = useMessages().frr;
  if (events.length === 0)
    return <p className="text-sm text-muted-foreground">{t.detail.historyEmpty}</p>;
  return (
    <ol
      className="divide-y rounded-lg border"
      aria-label={t.detail.history}
      data-testid="report-history"
    >
      {events.map((e) => (
        <li key={e.id} className="space-y-0.5 px-3 py-2 text-sm">
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <strong>{t.events[e.kind]}</strong>
            <span className="text-xs text-muted-foreground">
              {formatDateTime(e.createdAt)} · {e.actorName ?? t.system}
            </span>
          </p>
          {e.dueAt ? (
            <p className="text-xs text-muted-foreground">{t.eventDue(formatDateTime(e.dueAt))}</p>
          ) : null}
          {e.comment ? <p className="break-words whitespace-pre-wrap">{e.comment}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function Files({ report, canEdit }: { report: FranchiseReportDetailView; canEdit: boolean }) {
  const t = useMessages().frr.detail;
  const refresh = useReportRefresh();
  const input = useRef<HTMLInputElement>(null);
  const [fileKey, setFileKey] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (f: File) => franchiseReportsApi.uploadFile(report.id, f),
    onSuccess: () => {
      toast.success(t.fileUploaded);
      if (input.current) input.current.value = '';
      setFileKey((k) => k + 1);
      refresh();
    },
    onError: (e) => setFileError(actionErrorMessage(e, t.actionFailed)),
  });
  const remove = useMutation({
    mutationFn: (f: FranchiseReportFileView) => franchiseReportsApi.removeFile(report.id, f.id),
    onSuccess: () => {
      toast.success(t.fileRemoved);
      refresh();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.actionFailed)),
  });
  const download = async (f: FranchiseReportFileView) => {
    setDownloading(f.id);
    try {
      saveBlob(await franchiseReportsApi.downloadFile(report.id, f.id), f.originalName);
    } catch (e) {
      toast.error(actionErrorMessage(e, t.fileDownloadFailed));
    } finally {
      setDownloading(null);
    }
  };
  const onUpload = () => {
    setFileError(null);
    const f = input.current?.files?.[0];
    if (!f) return setFileError(t.fileRequired);
    if (!FILE_TYPES.includes(f.type)) return setFileError(t.fileType);
    if (f.size > MAX_BYTES) return setFileError(t.fileTooLarge);
    upload.mutate(f);
  };
  return (
    <div className="space-y-3">
      {report.files.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.filesEmpty}</p>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label={t.files}>
          {report.files.map((f) => (
            <li
              key={f.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0 break-all">
                {f.originalName}{' '}
                <span className="text-xs text-muted-foreground">{formatBytes(f.sizeBytes)}</span>
              </span>
              <span className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={downloading === f.id}
                  aria-label={`${t.fileDownload}: ${f.originalName}`}
                  onClick={() => void download(f)}
                >
                  <Download aria-hidden />
                  {t.fileDownload}
                </Button>
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    aria-label={`${t.fileRemove}: ${f.originalName}`}
                    onClick={() => remove.mutate(f)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <div className="space-y-1.5">
          <Label htmlFor="report-file">{t.fileUpload}</Label>
          <div className="flex flex-wrap gap-2">
            <FileInput
              id="report-file"
              key={fileKey}
              inputRef={input}
              accept={FILE_TYPES.join(',')}
              className="min-w-0 flex-1"
              aria-describedby="report-file-hint"
            />
            <Button type="button" onClick={onUpload} disabled={upload.isPending}>
              <Upload aria-hidden />
              {upload.isPending ? t.fileUploading : t.fileUpload}
            </Button>
          </div>
          <p id="report-file-hint" className="text-xs text-muted-foreground">
            {t.fileHint}
          </p>
          {fileError ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {fileError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CommentBox({ reportId }: { reportId: string }) {
  const t = useMessages().frr.detail;
  const refresh = useReportRefresh();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => franchiseReportsApi.comment(reportId, text.trim()),
    onSuccess: (saved) => {
      toast.success(t.commentSent);
      setText('');
      refresh(saved);
    },
    onError: (e) => setError(actionErrorMessage(e, t.actionFailed)),
  });
  return (
    <form
      noValidate
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!text.trim()) return setError(t.commentRequired);
        send.mutate();
      }}
    >
      <Label htmlFor="report-comment">{t.comments}</Label>
      <Textarea
        id="report-comment"
        rows={3}
        maxLength={4000}
        value={text}
        placeholder={t.commentPlaceholder}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={error ? true : undefined}
      />
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="sm" variant="outline" disabled={send.isPending}>
        {t.commentSend}
      </Button>
    </form>
  );
}

function Body({ id }: { id: string }) {
  const m = useMessages().frr;
  const t = m.detail;
  const { can, canNetwork } = useAuth();
  const refresh = useReportRefresh();
  const [decision, setDecision] = useState<'return' | 'accept' | null>(null);
  const [respOpen, setRespOpen] = useState(false);
  const q = useQuery({
    queryKey: reportKeys.detail(id),
    queryFn: () => franchiseReportsApi.get(id),
  });
  const act = useMutation({
    mutationFn: (kind: 'submit' | 'start') =>
      kind === 'submit' ? franchiseReportsApi.submit(id) : franchiseReportsApi.startReview(id),
    onSuccess: (saved, kind) => {
      toast.success(kind === 'submit' ? t.submitted : t.reviewStarted);
      refresh(saved);
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.actionFailed)),
  });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError || !q.data)
    return <ErrorState title={t.loadError} error={q.error} onRetry={() => void q.refetch()} />;
  const r = q.data;
  const has = (a: FranchiseReportDetailView['actions'][number]) => r.actions.includes(a);
  const canEdit = has('edit');
  const resubmit = r.status === 'NEEDS_REVISION';
  const canPickResponsible =
    canEdit &&
    (can(PERMISSIONS.FRANCHISE_PROFILE_MANAGE) ||
      can(PERMISSIONS.FRANCHISE_REPORTS_SUBMIT) ||
      can(PERMISSIONS.FRANCHISE_LAUNCH_MANAGE));
  const needFiles = r.minFiles > r.filesCount;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <ReportBadges report={r} />
        <div className="ml-auto flex flex-wrap gap-2">
          {has('submit') ? (
            <ConfirmDialog
              trigger={
                <Button
                  type="button"
                  size="sm"
                  disabled={act.isPending || needFiles}
                  data-testid="report-submit"
                >
                  {resubmit ? t.resubmit : t.submit}
                </Button>
              }
              title={t.submitConfirmTitle}
              description={t.submitConfirmText}
              confirmLabel={resubmit ? t.resubmit : t.submit}
              onConfirm={() => act.mutateAsync('submit')}
            />
          ) : null}
          {has('start_review') ? (
            <Button
              type="button"
              size="sm"
              disabled={act.isPending}
              onClick={() => act.mutate('start')}
              data-testid="report-start-review"
            >
              {t.startReview}
            </Button>
          ) : null}
          {has('return') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDecision('return')}
              data-testid="report-return"
            >
              {t.return}
            </Button>
          ) : null}
          {has('accept') ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setDecision('accept')}
              data-testid="report-accept"
            >
              {t.accept}
            </Button>
          ) : null}
        </div>
      </div>
      {has('submit') && needFiles ? (
        <p role="status" className="text-sm text-amber-900">
          {t.submitRequiresFiles(r.minFiles)}
        </p>
      ) : null}
      {resubmit ? (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          {t.revisionNote}
        </p>
      ) : null}
      {(r.status === 'SUBMITTED' || r.status === 'IN_REVIEW') &&
      !canNetwork(PERMISSIONS.FRANCHISE_REPORTS_REVIEW) ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t.waitingHq}. {m.noAutoAccept}
        </p>
      ) : null}

      <dl className="divide-y">
        <InfoRow label={t.organization}>
          <Link
            to={`/franchise/${r.organizationId}?tab=reports`}
            className="font-medium hover:text-primary hover:underline"
          >
            {r.organizationName}
          </Link>
        </InfoRow>
        <InfoRow label={t.type}>
          {r.typeName} · {FRANCHISE_REPORT_PERIODICITY_LABELS[r.periodicity]}
          {r.mandatory ? ` · ${m.flags.mandatory}` : ''}
        </InfoRow>
        <InfoRow label={t.period}>{periodLabel(r)}</InfoRow>
        <InfoRow label={t.due}>{formatDateTime(r.dueAt)}</InfoRow>
        <InfoRow label={t.submittedAt}>
          {r.submittedAt ? formatDateTime(r.submittedAt) : t.notSubmitted}
        </InfoRow>
        <InfoRow label={t.reviewDue}>
          {r.reviewDueAt ? formatDateTime(r.reviewDueAt) : t.reviewDueNone}
        </InfoRow>
        {r.returnedAt ? (
          <InfoRow label={t.returnedAt}>{formatDateTime(r.returnedAt)}</InfoRow>
        ) : null}
        {r.acceptedAt ? <InfoRow label={t.acceptedAt}>{formatDate(r.acceptedAt)}</InfoRow> : null}
        <InfoRow label={t.responsible}>
          <span className="flex flex-wrap items-center gap-2">
            {r.responsibleName ?? t.noResponsible}
            {canPickResponsible ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setRespOpen(true)}>
                {t.changeResponsible}
              </Button>
            ) : null}
          </span>
        </InfoRow>
      </dl>
      {canEdit && !canPickResponsible ? (
        <p className="text-xs text-muted-foreground">{t.responsibleNoRight}</p>
      ) : null}

      <Section title={t.files}>
        <Files report={r} canEdit={canEdit} />
      </Section>
      <Section title={t.history}>
        <Timeline events={r.history} />
      </Section>
      {has('comment') ? <CommentBox reportId={r.id} /> : null}

      {decision ? (
        <ReviewDecisionDialog
          reportId={r.id}
          mode={decision}
          onOpenChange={(o) => !o && setDecision(null)}
        />
      ) : null}
      {respOpen ? <ResponsibleDialog report={r} onOpenChange={setRespOpen} /> : null}
    </div>
  );
}

/** Карточка отчёта: статус и признаки просрочки, сроки, файлы, история, действия по правам. Идентификатор — в URL владельца. */
export function ReportDetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const m = useMessages().frr;
  return (
    <Sheet open={id !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-2 sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{m.title}</SheetTitle>
          <SheetDescription>{m.detail.sheetDescription}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {id ? <Body key={id} id={id} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
