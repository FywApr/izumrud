import {
  CHILD_DOCUMENT_TYPES,
  CHILD_DOCUMENT_TYPE_LABELS,
  MEDICAL_DOCUMENT_TYPES,
  type ChildDetail,
  type ChildDocumentType,
  type ChildDocumentView,
  type ChildDocumentsResponse,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Lock, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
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
import { childrenApi } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { formatBytes, saveBlob, todayInAlmaty } from '@/shared/lib/files';

function UploadDialog({
  child,
  open,
  onOpenChange,
}: {
  child: ChildDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().cp.detail.documents;
  const queryClient = useQueryClient();
  const types = CHILD_DOCUMENT_TYPES.filter(
    (type) => child.abilities.readMedicalDocuments || !MEDICAL_DOCUMENT_TYPES.includes(type),
  );
  const [type, setType] = useState<ChildDocumentType | ''>('');
  const [title, setTitle] = useState('');
  const [issuedAt, setIssuedAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const datesInvalid = Boolean(issuedAt && expiresAt && expiresAt < issuedAt);

  const upload = useMutation({
    mutationFn: () =>
      childrenApi.uploadDocument(child.id, {
        documentType: type as ChildDocumentType,
        title: title || undefined,
        issuedAt: issuedAt || undefined,
        expiresAt: expiresAt || undefined,
        file: file as File,
      }),
    onSuccess: () => {
      toast.success(m.uploaded);
      void queryClient.invalidateQueries({ queryKey: ['children', child.id] });
      void queryClient.invalidateQueries({ queryKey: ['children', 'list'] });
      onOpenChange(false);
      setType('');
      setTitle('');
      setIssuedAt('');
      setExpiresAt('');
      setFile(null);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{m.upload}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{m.type}</Label>
            <Select value={type} onValueChange={(v) => setType(v as ChildDocumentType)}>
              <SelectTrigger className="w-full" aria-label={m.type}>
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
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="doc-title">{m.title}</Label>
            <Input
              id="doc-title"
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="doc-issued">{m.issuedAt}</Label>
            <Input
              id="doc-issued"
              type="date"
              max={todayInAlmaty()}
              value={issuedAt}
              onChange={(e) => setIssuedAt(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="doc-expires">{m.expiresAt}</Label>
            <Input
              id="doc-expires"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              aria-invalid={datesInvalid}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="doc-file">{m.file}</Label>
            <Input
              id="doc-file"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-xs text-muted-foreground">{m.fileHint}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={!type || !file || datesInvalid || upload.isPending}
            onClick={() => upload.mutate()}
          >
            <Upload aria-hidden />
            {m.upload}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Документы ребёнка: загрузка, просмотр, скачивание через API; медицинские — по отдельному праву. */
export function ChildDocumentsTab({ child }: { child: ChildDetail }) {
  const m = useMessages();
  const d = m.cp.detail.documents;
  const [uploadOpen, setUploadOpen] = useState(false);
  const docs = useQuery<ChildDocumentsResponse, ApiError>({
    queryKey: ['children', child.id, 'documents'],
    queryFn: () => childrenApi.documents(child.id),
    enabled: child.abilities.readDocuments,
  });

  const columns = useMemo<DataTableColumn<ChildDocumentView>[]>(
    () => [
      {
        id: 'type',
        header: d.type,
        cell: ({ row }) => (
          <div className="min-w-40">
            <p className="font-medium">{CHILD_DOCUMENT_TYPE_LABELS[row.original.documentType]}</p>
            <p className="text-xs text-muted-foreground">
              {row.original.title ?? row.original.fileName} · {formatBytes(row.original.sizeBytes)}
            </p>
          </div>
        ),
      },
      {
        id: 'issued',
        header: d.issuedAt,
        cell: ({ row }) => formatDate(row.original.issuedAt, { timeZone: 'UTC' }),
      },
      {
        id: 'expires',
        header: d.expiresAt,
        cell: ({ row }) => formatDate(row.original.expiresAt, { timeZone: 'UTC' }),
      },
      {
        id: 'status',
        header: d.status,
        cell: ({ row }) =>
          row.original.status === 'ARCHIVED' ? (
            <StatusBadge tone="neutral" label={d.archived} />
          ) : row.original.isExpired ? (
            <StatusBadge tone="danger" label={d.expired} />
          ) : (
            <StatusBadge tone="success" label={d.active} />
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
          <Button
            variant="ghost"
            size="sm"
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
            {d.download}
          </Button>
        ),
      },
    ],
    [d, child.id],
  );

  if (!child.abilities.readDocuments) {
    return (
      <ErrorState variant="forbidden" title={m.common.forbiddenTitle} description={d.noAccess} />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {docs.data && docs.data.hiddenMedicalCount > 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Lock className="size-4" aria-hidden />
            {d.hiddenMedical(docs.data.hiddenMedicalCount)}
          </p>
        ) : (
          <span />
        )}
        {child.abilities.uploadDocuments ? (
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Upload aria-hidden />
            {d.upload}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={docs.data?.items}
        getRowId={(row) => row.id}
        isLoading={docs.isLoading}
        error={docs.error}
        onRetry={() => void docs.refetch()}
        emptyTitle={d.empty}
        caption={m.cp.detail.tabs.documents}
      />
      {child.abilities.uploadDocuments ? (
        <UploadDialog child={child} open={uploadOpen} onOpenChange={setUploadOpen} />
      ) : null}
    </div>
  );
}
