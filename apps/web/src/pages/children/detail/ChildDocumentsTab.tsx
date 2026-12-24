import { FileInput } from '@/components/common/FileInput';
import { DateField } from '@/components/common/DateField';
import {
  CHILD_DOCUMENT_TYPES,
  CHILD_DOCUMENT_TYPE_LABELS,
  DOCUMENT_TEMPLATE_TYPES,
  DOCUMENT_VERIFICATION_LABELS,
  MEDICAL_DOCUMENT_TYPES,
  MEDICAL_PURPOSE_LABELS,
  type ChildDetail,
  type ChildDocumentType,
  type ChildDocumentView,
  type ChildDocumentsResponse,
  type DocumentTemplateType,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Download, History, Lock, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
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
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { formatBytes, saveBlob, todayInAlmaty } from '@/shared/lib/files';
import { GeneratedDocumentsSection } from './GeneratedDocuments';
import { MedicalPanel } from './MedicalPanel';

const UTC = { timeZone: 'UTC' } as const;
const EXEMPTION_TYPES: ChildDocumentType[] = ['SICK_NOTE', 'MEDICAL_OTHER'];
const isMedical = (t: ChildDocumentType) => MEDICAL_DOCUMENT_TYPES.includes(t);

function useRefresh(childId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['children', childId] });
    void queryClient.invalidateQueries({ queryKey: ['children', 'list'] });
  };
}

/** Типы, для которых срок действия обязателен (С1: удостоверение многодетной семьи). */
const EXPIRY_REQUIRED: ChildDocumentType[] = ['LARGE_FAMILY_CERTIFICATE'];

export function UploadDialog({
  child,
  open,
  onOpenChange,
  fixedType,
  onUploaded,
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Тип зафиксирован (загрузка из формы скидки). */
  fixedType?: ChildDocumentType;
  onUploaded?: (doc: ChildDocumentView) => void;
}) {
  const m = useMessages();
  const d = m.cp.detail.documents;
  const c = m.care.documents;
  const refresh = useRefresh(child.id);
  const queryClient = useQueryClient();
  const types = CHILD_DOCUMENT_TYPES.filter(
    (type) => child.abilities.readMedicalDocuments || !isMedical(type),
  );
  const [typeState, setType] = useState<ChildDocumentType | ''>('');
  const type = fixedType ?? typeState;
  const expiryRequired = type !== '' && EXPIRY_REQUIRED.includes(type);
  const [fields, setFields] = useState({
    title: '',
    issuedAt: '',
    validFrom: '',
    expiresAt: '',
    exemptionFrom: '',
    exemptionTo: '',
    comment: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const set = (key: keyof typeof fields) => (e: { target: { value: string } }) =>
    setFields((f) => ({ ...f, [key]: e.target.value }));
  const datesInvalid =
    Boolean(fields.issuedAt && fields.expiresAt && fields.expiresAt < fields.issuedAt) ||
    Boolean(fields.validFrom && fields.expiresAt && fields.expiresAt < fields.validFrom) ||
    Boolean(
      fields.exemptionFrom && fields.exemptionTo && fields.exemptionTo < fields.exemptionFrom,
    ) ||
    Boolean(fields.exemptionFrom) !== Boolean(fields.exemptionTo) ||
    (expiryRequired && !fields.expiresAt);

  const upload = useMutation({
    mutationFn: () =>
      childrenApi.uploadDocument(child.id, {
        documentType: type as ChildDocumentType,
        ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v)),
        file: file as File,
      }),
    onSuccess: (doc) => {
      toast.success(d.uploaded);
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['children', child.id, 'documents'] });
      onUploaded?.(doc);
      onOpenChange(false);
      setType('');
      setFields({
        title: '',
        issuedAt: '',
        validFrom: '',
        expiresAt: '',
        exemptionFrom: '',
        exemptionTo: '',
        comment: '',
      });
      setFile(null);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const date = (
    id: string,
    label: string,
    key: keyof typeof fields,
    max?: string,
    required = false,
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {label}
        {required ? ' *' : ''}
      </Label>
      <DateField
        invalidValue="raw"
        id={id}
        clearable
        max={max}
        value={fields[key]}
        aria-invalid={required && !fields[key] ? true : undefined}
        aria-describedby={required && !fields[key] ? `${id}-required` : undefined}
        onChange={(v) => setFields((f) => ({ ...f, [key]: v }))}
      />
      {required && !fields[key] ? (
        <p id={`${id}-required`} className="text-xs text-destructive">
          {m.disc.uploadRequiresExpiry}
        </p>
      ) : null}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{d.upload}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{d.type}</Label>
            {fixedType ? (
              <p className="text-sm font-medium">{CHILD_DOCUMENT_TYPE_LABELS[fixedType]}</p>
            ) : (
              <Select value={type} onValueChange={(v) => setType(v as ChildDocumentType)}>
                <SelectTrigger className="w-full" aria-label={d.type}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {types.map((t) => (
                    <SelectItem key={t} value={t}>
                      {CHILD_DOCUMENT_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="doc-title">{d.title}</Label>
            <Input id="doc-title" maxLength={255} value={fields.title} onChange={set('title')} />
          </div>
          {date('doc-issued', d.issuedAt, 'issuedAt', todayInAlmaty())}
          {type && isMedical(type) ? date('doc-valid-from', c.validFrom, 'validFrom') : null}
          {date('doc-expires', d.expiresAt, 'expiresAt', undefined, expiryRequired)}
          {type && EXEMPTION_TYPES.includes(type) ? (
            <>
              {date('doc-ex-from', c.exemptionFrom, 'exemptionFrom')}
              {date('doc-ex-to', c.exemptionTo, 'exemptionTo')}
            </>
          ) : null}
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="doc-comment">{c.comment}</Label>
            <Textarea
              id="doc-comment"
              rows={2}
              maxLength={2000}
              value={fields.comment}
              onChange={set('comment')}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="doc-file">{d.file}</Label>
            <FileInput
              id="doc-file"
              value={file}
              accept="application/pdf,image/jpeg,image/png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-xs text-muted-foreground">{c.fileHint}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.care.common.cancel}
          </Button>
          <Button
            disabled={!type || !file || datesInvalid || upload.isPending}
            onClick={() => upload.mutate()}
          >
            <Upload aria-hidden />
            {d.upload}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VerifyDialog({
  child,
  doc,
  onClose,
}: {
  child: ChildDetail;
  doc: ChildDocumentView;
  onClose: () => void;
}) {
  const m = useMessages().care;
  const refresh = useRefresh(child.id);
  const [comment, setComment] = useState('');
  const mutation = useMutation({
    mutationFn: (status: 'VERIFIED' | 'REJECTED') =>
      childrenApi.verifyDocument(child.id, doc.id, {
        status,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(m.documents.verified);
      refresh();
      onClose();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.documents.verifyTitle}</DialogTitle>
          <DialogDescription>
            {CHILD_DOCUMENT_TYPE_LABELS[doc.documentType]} · {doc.title ?? doc.fileName}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="verify-comment">{m.documents.rejectReason}</Label>
          <Textarea
            id="verify-comment"
            rows={3}
            maxLength={1000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!comment.trim() || mutation.isPending}
            onClick={() => mutation.mutate('REJECTED')}
          >
            {m.documents.reject}
          </Button>
          <Button disabled={mutation.isPending} onClick={() => mutation.mutate('VERIFIED')}>
            <BadgeCheck aria-hidden />
            {m.documents.approve}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DocumentHistoryDialog({
  childId,
  doc,
  onClose,
}: {
  childId: string;
  doc: ChildDocumentView;
  onClose: () => void;
}) {
  const m = useMessages();
  const history = useQuery({
    queryKey: ['children', childId, 'documents', doc.id, 'history'],
    queryFn: () => childrenApi.documentHistory(childId, doc.id),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.care.documents.historyTitle}</DialogTitle>
          <DialogDescription>{CHILD_DOCUMENT_TYPE_LABELS[doc.documentType]}</DialogDescription>
        </DialogHeader>
        {history.data?.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.care.documents.noHistory}</p>
        ) : null}
        <ol className="space-y-2">
          {(history.data ?? []).map((h) => (
            <li key={h.id} className="text-sm">
              <span className="font-medium">{m.cp.historyActions[h.action] ?? h.action}</span>
              <span className="block text-xs text-muted-foreground">
                {h.actor?.fullName ?? '—'} · {formatDateTime(h.createdAt)}
              </span>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

type TypeFilter = 'ALL' | 'MEDICAL' | 'NON_MEDICAL' | ChildDocumentType;
type StatusFilter = 'ALL' | 'ACTIVE' | 'EXPIRED' | 'PENDING' | 'ARCHIVED';

/**
 * Документы ребёнка (ТЗ 2.1.2, 2.1.28): назначение, сроки, освобождение, проверка, история;
 * медицинский допуск и документы по шаблонам. Медицинские файлы — только по праву.
 */
export function ChildDocumentsTab({ child }: { child: ChildDetail }) {
  const m = useMessages();
  const d = m.cp.detail.documents;
  const c = m.care.documents;
  const [params] = useSearchParams();
  const generateParam = params.get('generate');
  const initialType = (DOCUMENT_TEMPLATE_TYPES as readonly string[]).includes(generateParam ?? '')
    ? (generateParam as DocumentTemplateType)
    : undefined;
  const [uploadOpen, setUploadOpen] = useState(false);
  const [verifying, setVerifying] = useState<ChildDocumentView | null>(null);
  const [historyOf, setHistoryOf] = useState<ChildDocumentView | null>(null);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const docs = useQuery<ChildDocumentsResponse, ApiError>({
    queryKey: ['children', child.id, 'documents'],
    queryFn: () => childrenApi.documents(child.id),
    enabled: child.abilities.readDocuments,
  });

  const items = (docs.data?.items ?? []).filter((doc) => {
    const typeOk =
      typeFilter === 'ALL' ||
      (typeFilter === 'MEDICAL' && doc.isMedical) ||
      (typeFilter === 'NON_MEDICAL' && !doc.isMedical) ||
      doc.documentType === typeFilter;
    const statusOk =
      statusFilter === 'ALL' ||
      (statusFilter === 'ARCHIVED' && doc.status === 'ARCHIVED') ||
      (statusFilter === 'EXPIRED' && doc.status === 'ACTIVE' && doc.isExpired) ||
      (statusFilter === 'ACTIVE' && doc.status === 'ACTIVE' && !doc.isExpired) ||
      (statusFilter === 'PENDING' && doc.verificationStatus === 'PENDING');
    return typeOk && statusOk;
  });

  const columns = useMemo<DataTableColumn<ChildDocumentView>[]>(
    () => [
      {
        id: 'type',
        header: d.type,
        cell: ({ row }) => (
          <div className="min-w-44">
            <p className="font-medium">{CHILD_DOCUMENT_TYPE_LABELS[row.original.documentType]}</p>
            {row.original.isMedical ? (
              <p className="text-xs text-primary">
                {
                  MEDICAL_PURPOSE_LABELS[
                    row.original.documentType as keyof typeof MEDICAL_PURPOSE_LABELS
                  ]
                }
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {row.original.title ?? row.original.fileName} · {formatBytes(row.original.sizeBytes)}
            </p>
            {row.original.comment ? (
              <p className="text-xs text-muted-foreground">{row.original.comment}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: 'validity',
        header: c.validity,
        cell: ({ row }) => (
          <span className="text-xs whitespace-nowrap">
            {row.original.issuedAt
              ? `${d.issuedAt}: ${formatDate(row.original.issuedAt, UTC)}`
              : null}
            {row.original.validFrom || row.original.expiresAt ? (
              <span className="block">
                {row.original.validFrom
                  ? `${formatDate(row.original.validFrom, UTC)} — ${row.original.expiresAt ? formatDate(row.original.expiresAt, UTC) : m.care.medical.indefinite}`
                  : `${m.cp.medical.until} ${formatDate(row.original.expiresAt, UTC)}`}
              </span>
            ) : null}
            {row.original.exemptionFrom ? (
              <span className="block text-amber-700">
                {c.exemption}: {formatDate(row.original.exemptionFrom, UTC)} —{' '}
                {formatDate(row.original.exemptionTo, UTC)}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'status',
        header: d.status,
        cell: ({ row }) => (
          <span className="flex flex-col items-start gap-1">
            {row.original.status === 'ARCHIVED' ? (
              <StatusBadge tone="neutral" label={d.archived} />
            ) : row.original.isExpired ? (
              <StatusBadge tone="danger" label={d.expired} />
            ) : (
              <StatusBadge tone="success" label={d.active} />
            )}
            {row.original.verificationStatus ? (
              <StatusBadge
                tone={
                  row.original.verificationStatus === 'VERIFIED'
                    ? 'success'
                    : row.original.verificationStatus === 'REJECTED'
                      ? 'danger'
                      : 'warning'
                }
                label={DOCUMENT_VERIFICATION_LABELS[row.original.verificationStatus]}
              />
            ) : null}
            {row.original.verifiedBy ? (
              <span className="text-[11px] text-muted-foreground">
                {c.by} {row.original.verifiedBy.fullName}
                {row.original.verifiedAt ? `, ${formatDateTime(row.original.verifiedAt)}` : ''}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'uploaded',
        header: d.uploadedBy,
        cell: ({ row }) => (
          <span className="text-xs">
            {row.original.uploadedBy?.fullName ?? '—'}
            <span className="block text-muted-foreground">
              {formatDateTime(row.original.createdAt)}
            </span>
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex justify-end gap-0.5">
            {row.original.isMedical && child.abilities.manageMedical ? (
              <Button
                variant="ghost"
                size="icon-sm"
                title={c.verify}
                aria-label={`${c.verify}: ${CHILD_DOCUMENT_TYPE_LABELS[row.original.documentType]}`}
                onClick={() => setVerifying(row.original)}
              >
                <BadgeCheck aria-hidden />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${m.care.common.history}: ${CHILD_DOCUMENT_TYPE_LABELS[row.original.documentType]}`}
              onClick={() => setHistoryOf(row.original)}
            >
              <History aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${d.download}: ${row.original.fileName}`}
              onClick={async () => {
                try {
                  saveBlob(
                    await childrenApi.documentBlob(child.id, row.original.id),
                    row.original.fileName,
                  );
                } catch (error) {
                  toast.error(toApiError(error).message);
                }
              }}
            >
              <Download aria-hidden />
            </Button>
          </div>
        ),
      },
    ],
    [d, c, m, child.id, child.abilities.manageMedical],
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <MedicalPanel child={child} />
        <GeneratedDocumentsSection child={child} initialType={initialType} />
      </div>
      {!child.abilities.readDocuments ? (
        <ErrorState variant="forbidden" title={m.common.forbiddenTitle} description={d.noAccess} />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect
              label={c.filterType}
              value={typeFilter}
              onChange={(v) => setTypeFilter(v as TypeFilter)}
              options={[
                { value: 'ALL', label: m.care.common.all },
                { value: 'MEDICAL', label: c.medicalOnly },
                { value: 'NON_MEDICAL', label: c.otherOnly },
                ...CHILD_DOCUMENT_TYPES.map((t) => ({
                  value: t,
                  label: CHILD_DOCUMENT_TYPE_LABELS[t],
                })),
              ]}
            />
            <FilterSelect
              label={c.filterStatus}
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as StatusFilter)}
              options={[
                { value: 'ALL', label: m.care.common.all },
                { value: 'ACTIVE', label: c.statusActive },
                { value: 'EXPIRED', label: c.statusExpired },
                { value: 'PENDING', label: c.statusPending },
                { value: 'ARCHIVED', label: c.statusArchived },
              ]}
            />
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {docs.data && docs.data.hiddenMedicalCount > 0 ? (
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Lock className="size-4" aria-hidden />
                  {d.hiddenMedical(docs.data.hiddenMedicalCount)}
                </span>
              ) : null}
              {child.abilities.uploadDocuments ? (
                <Button onClick={() => setUploadOpen(true)}>
                  <Upload aria-hidden />
                  {d.upload}
                </Button>
              ) : null}
            </span>
          </div>
          <DataTable
            columns={columns}
            data={docs.data ? items : undefined}
            getRowId={(row) => row.id}
            isLoading={docs.isLoading}
            error={docs.error}
            onRetry={() => void docs.refetch()}
            emptyTitle={d.empty}
            caption={m.cp.detail.tabs.documents}
          />
        </div>
      )}
      {child.abilities.uploadDocuments ? (
        <UploadDialog child={child} open={uploadOpen} onOpenChange={setUploadOpen} />
      ) : null}
      {verifying ? (
        <VerifyDialog child={child} doc={verifying} onClose={() => setVerifying(null)} />
      ) : null}
      {historyOf ? (
        <DocumentHistoryDialog
          childId={child.id}
          doc={historyOf}
          onClose={() => setHistoryOf(null)}
        />
      ) : null}
    </div>
  );
}
