import {
  DOCUMENT_TEMPLATE_TYPE_LABELS,
  GENERATED_DOCUMENT_STAGE_LABELS,
  TEMPLATE_PLACEHOLDERS,
  type ChildDetail,
  type DocumentTemplateType,
  type GeneratedDocumentView,
  type TemplatePlaceholder,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Download, Eye, FilePlus2, FileText, PenLine, Printer } from 'lucide-react';
import { useState } from 'react';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { documentsApi, downloadBlob, openBlob, tasksApi } from '@/shared/api/care-api';
import { enrollmentsApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { PanelCard } from './ChildSidePanel';

const NO_SERVICE = '__none__';

/** Формирование документа по шаблону (ТЗ 2.1.30): предпросмотр, PDF, докладная — задачей адресату. */
export function GenerateDocumentDialog({
  child,
  open,
  onOpenChange,
  initialType,
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialType?: DocumentTemplateType;
}) {
  const m = useMessages().care;
  const queryClient = useQueryClient();
  const templates = useQuery({
    queryKey: ['document-templates'],
    queryFn: () => documentsApi.templates(),
    enabled: open,
  });
  const services = useQuery({
    queryKey: ['child-services', child.id],
    queryFn: () => enrollmentsApi.childServices(child.id),
    enabled: open,
    retry: false,
  });
  const list = (templates.data ?? []).filter((t) => !initialType || t.type === initialType);
  const [templateId, setTemplateId] = useState('');
  const template =
    list.find((t) => t.id === templateId) ?? (list.length === 1 ? list[0] : undefined);
  const [basis, setBasis] = useState('');
  const [serviceId, setServiceId] = useState(NO_SERVICE);
  const [addresseeId, setAddresseeId] = useState('');
  const [event, setEvent] = useState('');
  const [proposals, setProposals] = useState('');
  const branchId = child.branches[0]?.id ?? '';
  const isMemo = template?.type === 'MEMO';
  const addressees = useQuery({
    queryKey: ['task-assignees', branchId, 'MEMO'],
    queryFn: () => tasksApi.assignees(branchId, 'MEMO'),
    enabled: open && isMemo && Boolean(branchId),
  });
  const allServices = [...(services.data?.active ?? []), ...(services.data?.ended ?? [])];
  const body = template
    ? {
        templateId: template.id,
        childId: child.id,
        ...(basis.trim() ? { basis: basis.trim() } : {}),
        ...(serviceId !== NO_SERVICE ? { relatedServiceId: serviceId } : {}),
        ...(isMemo
          ? {
              memo: {
                addresseeId,
                event: event.trim(),
                ...(proposals.trim() ? { proposals: proposals.trim() } : {}),
              },
            }
          : {}),
      }
    : null;
  const ready = Boolean(body) && (!isMemo || (addresseeId && event.trim()));
  const preview = useMutation({
    mutationFn: () => documentsApi.preview(body as NonNullable<typeof body>),
    onError: (error) => toast.error(toApiError(error).message),
  });
  const generate = useMutation({
    mutationFn: () => documentsApi.generate(body as NonNullable<typeof body>),
    onSuccess: () => {
      toast.success(isMemo ? m.generated.memoSent : m.generated.generated);
      void queryClient.invalidateQueries({ queryKey: ['children', child.id, 'generated'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const placeholderLabel = (key: string) =>
    TEMPLATE_PLACEHOLDERS[key as TemplatePlaceholder] ?? key;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {initialType === 'MEMO' ? m.generated.memo : m.generated.generate}
          </DialogTitle>
          <DialogDescription>{child.fullName}</DialogDescription>
        </DialogHeader>
        {templates.data && list.length === 0 ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
            {m.generated.noTemplates}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{m.generated.template}</Label>
              <Select value={template?.id ?? ''} onValueChange={setTemplateId}>
                <SelectTrigger className="w-full" aria-label={m.generated.template}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {list.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {DOCUMENT_TEMPLATE_TYPE_LABELS[t.type]} · {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {template && !template.isOfficial ? (
                <StatusBadge tone="warning" label={m.generated.unofficial} />
              ) : null}
            </div>
            {isMemo ? (
              <>
                <div className="space-y-1.5">
                  <Label>{m.generated.addressee}</Label>
                  <Select value={addresseeId} onValueChange={setAddresseeId}>
                    <SelectTrigger className="w-full" aria-label={m.generated.addressee}>
                      <SelectValue placeholder="—" />
                    </SelectTrigger>
                    <SelectContent>
                      {(addressees.data ?? []).map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.fullName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="memo-event">{m.generated.event}</Label>
                  <Textarea
                    id="memo-event"
                    rows={3}
                    maxLength={5000}
                    value={event}
                    onChange={(e) => setEvent(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="memo-proposals">{m.generated.proposals}</Label>
                  <Textarea
                    id="memo-proposals"
                    rows={2}
                    maxLength={5000}
                    value={proposals}
                    onChange={(e) => setProposals(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <Label>{m.generated.service}</Label>
                <Select value={serviceId} onValueChange={setServiceId}>
                  <SelectTrigger className="w-full" aria-label={m.generated.service}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_SERVICE}>{m.generated.noService}</SelectItem>
                    {allServices.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.tariff.name} ·{' '}
                        {s.status === 'ACTIVE' ? 'действует' : `завершена ${s.endedOn ?? ''}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="doc-basis">{m.generated.basis}</Label>
              <Textarea
                id="doc-basis"
                rows={2}
                maxLength={2000}
                value={basis}
                onChange={(e) => setBasis(e.target.value)}
              />
            </div>
            {preview.data ? (
              <div className="space-y-2">
                <pre
                  className="max-h-72 overflow-auto rounded-xl border bg-muted/30 p-3 font-sans text-sm whitespace-pre-wrap"
                  data-testid="document-preview"
                >
                  {preview.data.content}
                </pre>
                {preview.data.missing.length ? (
                  <p className="text-xs text-amber-700">
                    {m.generated.missing(preview.data.missing.map(placeholderLabel).join(', '))}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            variant="outline"
            disabled={!ready || preview.isPending}
            onClick={() => preview.mutate()}
          >
            <Eye aria-hidden />
            {m.generated.preview}
          </Button>
          <Button disabled={!ready || generate.isPending} onClick={() => generate.mutate()}>
            <FilePlus2 aria-hidden />
            {m.generated.generate}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Отметка подписи (ТЗ 2.1.8: «скачать, подписать, печать — ДА»): подтверждение сотрудником факта
 * подписи на бумаге. Это не электронная подпись (Q-D2) и не ставится автоматически.
 */
function SignDialog({
  childId,
  doc,
  onOpenChange,
}: {
  childId: string;
  doc: GeneratedDocumentView;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().care;
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const mutation = useMutation({
    mutationFn: () =>
      documentsApi.setStage(childId, doc.id, { stage: 'SIGNED', note: note.trim() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['children', childId, 'generated'] });
      toast.success(m.stage.signedOk);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.stage.signTitle}</DialogTitle>
          <DialogDescription>{m.stage.signHint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="sign-note">{m.stage.signNote}</Label>
          <Textarea
            id="sign-note"
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button disabled={!note.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.stage.markSigned}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Журнал сформированных документов ребёнка: просмотр/печать PDF, связь с задачей. */
export function GeneratedDocumentsSection({
  child,
  initialType,
}: {
  child: ChildDetail;
  initialType?: DocumentTemplateType;
}) {
  const m = useMessages().care;
  const [dialog, setDialog] = useState<{ type?: DocumentTemplateType } | null>(
    initialType ? { type: initialType } : null,
  );
  const docs = useQuery({
    queryKey: ['children', child.id, 'generated'],
    queryFn: () => documentsApi.generated(child.id),
    retry: false,
  });
  const canGenerate = child.abilities.generateDocuments;
  const queryClient = useQueryClient();
  const [signing, setSigning] = useState<GeneratedDocumentView | null>(null);
  const ready = useMutation({
    mutationFn: (id: string) => documentsApi.setStage(child.id, id, { stage: 'READY_TO_PRINT' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['children', child.id, 'generated'] });
      toast.success(m.stage.readyOk);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <PanelCard
      icon={FileText}
      title={m.generated.title}
      action={
        canGenerate ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setDialog({ type: 'MEMO' })}>
              {m.generated.memo}
            </Button>
            <Button size="sm" onClick={() => setDialog({})}>
              <FilePlus2 aria-hidden />
              {m.generated.generate}
            </Button>
          </div>
        ) : null
      }
    >
      {docs.data && docs.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.generated.empty}</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {(docs.data ?? []).map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              data-testid="generated-document"
            >
              <span className="min-w-0 text-sm">
                <span className="font-medium">{DOCUMENT_TEMPLATE_TYPE_LABELS[d.type]}</span> ·{' '}
                {d.templateName}{' '}
                <StatusBadge
                  label={GENERATED_DOCUMENT_STAGE_LABELS[d.stage]}
                  tone={
                    d.stage === 'SIGNED'
                      ? 'success'
                      : d.stage === 'READY_TO_PRINT'
                        ? 'info'
                        : 'neutral'
                  }
                  className="ml-1 align-middle"
                />
                <span className="block text-xs text-muted-foreground">
                  {formatDateTime(d.generatedAt)} · {d.generatedBy?.fullName ?? '—'} ·{' '}
                  {m.generated.version(d.templateVersion)}
                  {d.isOfficialTemplate ? '' : ` · ${m.generated.unofficial}`}
                  {d.expulsionId ? ` · ${m.stage.byExpulsion}` : ''}
                </span>
                {d.stage === 'SIGNED' && d.signatureNote ? (
                  <span className="block text-xs text-muted-foreground">
                    {m.stage.signedBy(d.signedBy?.fullName ?? '—', formatDateTime(d.signedAt))}:{' '}
                    {d.signatureNote}
                  </span>
                ) : null}
              </span>
              <span className="flex items-center gap-1">
                {d.relatedTaskId ? (
                  <Button asChild size="sm" variant="ghost">
                    <Link to={`/tasks/${d.relatedTaskId}`}>{m.generated.task}</Link>
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      openBlob(await documentsApi.pdf(child.id, d.id));
                    } catch (error) {
                      toast.error(toApiError(error).message);
                    }
                  }}
                >
                  <Printer aria-hidden />
                  {m.common.print}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${m.common.download}: ${DOCUMENT_TEMPLATE_TYPE_LABELS[d.type]}`}
                  onClick={async () => {
                    try {
                      downloadBlob(
                        await documentsApi.pdf(child.id, d.id),
                        `${DOCUMENT_TEMPLATE_TYPE_LABELS[d.type]}.pdf`,
                      );
                    } catch (error) {
                      toast.error(toApiError(error).message);
                    }
                  }}
                >
                  <Download aria-hidden />
                </Button>
                {canGenerate && d.stage === 'GENERATED' && d.isOfficialTemplate ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={ready.isPending}
                    onClick={() => ready.mutate(d.id)}
                  >
                    <CheckCheck aria-hidden />
                    {m.stage.markReady}
                  </Button>
                ) : null}
                {canGenerate && d.stage === 'READY_TO_PRINT' ? (
                  <Button size="sm" variant="outline" onClick={() => setSigning(d)}>
                    <PenLine aria-hidden />
                    {m.stage.markSigned}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {signing ? (
        <SignDialog childId={child.id} doc={signing} onOpenChange={(o) => !o && setSigning(null)} />
      ) : null}
      {dialog ? (
        <GenerateDocumentDialog
          child={child}
          open
          initialType={dialog.type}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
    </PanelCard>
  );
}
