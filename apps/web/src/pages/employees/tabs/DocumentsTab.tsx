import { FileInput } from '@/components/common/FileInput';
import { DateField } from '@/components/common/DateField';
import {
  COACH_REQUIRED_DOCUMENT_TYPES,
  EMPLOYEE_DOCUMENT_TYPES,
  EMPLOYEE_DOCUMENT_TYPE_LABELS,
  isSensitiveEmployeeDocumentType,
  type EmployeeDetailView,
  type EmployeeDocumentType,
  type EmployeeDocumentView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BadgeCheck,
  Download,
  FileText,
  Lock,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { FormField } from '@/components/common/FormField';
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
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { formatBytes, saveBlob } from '@/shared/lib/files';
import { FieldSelect } from '../FieldSelect';
import { DocumentStatusBadge } from '../employee-ui';
import { TabError } from './shared';
import { UTC } from './constants';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function UploadDialog({
  employee,
  presetType,
  onOpenChange,
}: {
  employee: EmployeeDetailView;
  presetType?: EmployeeDocumentType;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.documents;
  const queryClient = useQueryClient();
  const types = EMPLOYEE_DOCUMENT_TYPES.filter(
    (x) => employee.abilities.readMedicalDocuments || !isSensitiveEmployeeDocumentType(x),
  );
  const [type, setType] = useState<EmployeeDocumentType | ''>(presetType ?? '');
  const [title, setTitle] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const datesInvalid = Boolean(issuedOn && validUntil && validUntil < issuedOn);
  const mutation = useMutation({
    mutationFn: () =>
      employeesApi.uploadDocument(employee.id, {
        type: type as EmployeeDocumentType,
        title: title.trim() || undefined,
        issuedOn: DATE.test(issuedOn) ? issuedOn : undefined,
        validUntil: DATE.test(validUntil) ? validUntil : undefined,
        file: file as File,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(t.uploaded);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.upload}</DialogTitle>
          <DialogDescription>{t.replaceNote}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label={t.type} required className="sm:col-span-2">
            <FieldSelect
              value={type}
              onChange={(v) => setType(v as EmployeeDocumentType)}
              placeholder="—"
              options={types.map((x) => ({ value: x, label: EMPLOYEE_DOCUMENT_TYPE_LABELS[x] }))}
            />
          </FormField>
          <FormField label={t.title_} className="sm:col-span-2">
            <Input maxLength={255} value={title} onChange={(e) => setTitle(e.target.value)} />
          </FormField>
          <FormField label={t.issuedOn}>
            <DateField invalidValue="raw" clearable value={issuedOn} onChange={setIssuedOn} />
          </FormField>
          <FormField
            label={t.validUntil}
            description={t.validUntilHint}
            error={datesInvalid ? t.datesInvalid : undefined}
          >
            <DateField invalidValue="raw" clearable value={validUntil} onChange={setValidUntil} />
          </FormField>
          <FormField label={t.file} required description={t.fileHint} className="sm:col-span-2">
            <FileInput
              value={file}
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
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
            disabled={!type || !file || datesInvalid || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            <Upload aria-hidden />
            {t.upload}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Документы (ТЗ 2.3.2–2.3.3): статус вычисляет сервер (действует / истекает / истёк / отсутствует).
 * Блок «4 справки тренера» и чувствительные типы появляются только при праве на них.
 */
export function DocumentsTab({ employee }: { employee: EmployeeDetailView }) {
  const m = useMessages().emp;
  const t = m.documents;
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [uploadFor, setUploadFor] = useState<{ type?: EmployeeDocumentType } | null>(null);
  const canManage = employee.abilities.manageDocuments && employee.status !== 'DISMISSED';
  const list = useQuery({
    queryKey: ['employees', employee.id, 'documents', archived],
    queryFn: () => employeesApi.documents(employee.id, archived),
    enabled: employee.abilities.readDocuments,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['employees'] });
  const onError = (e: unknown) => toast.error(toApiError(e).message);
  const verify = useMutation({
    mutationFn: (v: { id: string; status: 'VERIFIED' | 'REJECTED' }) =>
      employeesApi.verifyDocument(employee.id, v.id, v.status),
    onSuccess: () => {
      toast.success(t.verified);
      refresh();
    },
    onError,
  });
  const archive = useMutation({
    mutationFn: (id: string) => employeesApi.archiveDocument(employee.id, id),
    onSuccess: () => {
      toast.success(t.archived);
      refresh();
    },
    onError,
  });
  const download = useMutation({
    mutationFn: (d: EmployeeDocumentView) =>
      employeesApi.documentBlob(employee.id, d.id).then((blob) => ({ blob, d })),
    onSuccess: ({ blob, d }) => saveBlob(blob, d.fileName),
    onError,
  });

  const columns = useMemo<DataTableColumn<EmployeeDocumentView>[]>(
    () => [
      {
        id: 'type',
        header: t.columns.type,
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5">
            {row.original.isSensitive ? (
              <Lock className="size-3.5" aria-label={t.sensitive} />
            ) : null}
            {EMPLOYEE_DOCUMENT_TYPE_LABELS[row.original.type]}
          </span>
        ),
      },
      { id: 'title', header: t.columns.title, cell: ({ row }) => row.original.title ?? '—' },
      {
        id: 'issued',
        header: t.columns.issued,
        cell: ({ row }) => formatDate(row.original.issuedOn, UTC),
      },
      {
        id: 'valid',
        header: t.columns.valid,
        cell: ({ row }) =>
          row.original.validUntil ? formatDate(row.original.validUntil, UTC) : t.perpetual,
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) =>
          row.original.archivedAt ? (
            <StatusBadge label={t.archivedLabel} />
          ) : (
            <DocumentStatusBadge status={row.original.status} />
          ),
      },
      {
        id: 'verification',
        header: t.columns.verification,
        cell: ({ row }) => (
          <StatusBadge
            label={m.verification[row.original.verificationStatus]}
            tone={
              row.original.verificationStatus === 'VERIFIED'
                ? 'success'
                : row.original.verificationStatus === 'REJECTED'
                  ? 'danger'
                  : 'neutral'
            }
          />
        ),
      },
      {
        id: 'file',
        header: t.columns.file,
        cell: ({ row }) => (
          <span className="block min-w-28 break-all">
            {row.original.fileName}
            <span className="block text-[11px] text-muted-foreground">
              {formatBytes(row.original.sizeBytes)}
            </span>
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.columns.actions}</span>,
        cell: ({ row }) => {
          const d = row.original;
          const label = EMPLOYEE_DOCUMENT_TYPE_LABELS[d.type];
          return (
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${t.download}: ${label}`}
                disabled={download.isPending}
                onClick={() => download.mutate(d)}
              >
                <Download aria-hidden />
              </Button>
              {canManage && !d.archivedAt ? (
                <>
                  {d.verificationStatus !== 'VERIFIED' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${t.verify}: ${label}`}
                      title={t.verify}
                      onClick={() => verify.mutate({ id: d.id, status: 'VERIFIED' })}
                    >
                      <BadgeCheck aria-hidden />
                    </Button>
                  ) : null}
                  {d.verificationStatus !== 'REJECTED' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${t.rejectDoc}: ${label}`}
                      title={t.rejectDoc}
                      onClick={() => verify.mutate({ id: d.id, status: 'REJECTED' })}
                    >
                      <XCircle aria-hidden />
                    </Button>
                  ) : null}
                  <ConfirmDialog
                    trigger={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${t.archive}: ${label}`}
                        title={t.archive}
                      >
                        <Archive aria-hidden />
                      </Button>
                    }
                    title={t.archiveTitle}
                    description={t.archiveText}
                    onConfirm={() => archive.mutateAsync(d.id)}
                  />
                </>
              ) : null}
            </div>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, m, canManage, download.isPending],
  );

  if (!employee.abilities.readDocuments)
    return <EmptyState icon={Lock} title={t.title} description={t.noAccess} />;

  const certs = list.data?.coachCertificates ?? null;
  return (
    <div className="space-y-4">
      {employee.isCoach ? (
        <PanelCard icon={ShieldCheck} title={t.coachCertificates}>
          {certs ? (
            <ul className="divide-y divide-border/60" data-testid="coach-certificates">
              {COACH_REQUIRED_DOCUMENT_TYPES.map((type) => {
                const c = certs.find((x) => x.type === type);
                const status = c?.status ?? 'MISSING';
                return (
                  <li
                    key={type}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{EMPLOYEE_DOCUMENT_TYPE_LABELS[type]}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c?.issuedOn ? `${t.issuedOn}: ${formatDate(c.issuedOn, UTC)}` : ''}
                        {c?.validUntil
                          ? ` · ${t.validUntil}: ${formatDate(c.validUntil, UTC)}`
                          : ''}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <DocumentStatusBadge status={status} />
                      {canManage ? (
                        <Button size="sm" variant="outline" onClick={() => setUploadFor({ type })}>
                          <Upload aria-hidden />
                          {t.upload}
                        </Button>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : list.isSuccess ? (
            <p className="text-sm text-muted-foreground">{t.coachCertificatesHidden}</p>
          ) : null}
        </PanelCard>
      ) : null}
      <PanelCard
        icon={FileText}
        title={t.title}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={archived}
              onClick={() => setArchived((v) => !v)}
            >
              {t.showArchived}
            </Button>
            {canManage ? (
              <Button size="sm" onClick={() => setUploadFor({})}>
                <Upload aria-hidden />
                {t.upload}
              </Button>
            ) : null}
          </div>
        }
      >
        {list.error ? (
          <TabError error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <>
            {list.data ? (
              <p className="mb-2 text-xs text-muted-foreground">
                {t.expiringIn(list.data.expiringDays)}. {t.sensitiveNote}
              </p>
            ) : null}
            <DataTable
              columns={columns}
              data={list.data?.items}
              getRowId={(r) => r.id}
              isLoading={list.isLoading}
              emptyTitle={t.empty}
              caption={t.title}
            />
          </>
        )}
      </PanelCard>
      {uploadFor ? (
        <UploadDialog
          employee={employee}
          presetType={uploadFor.type}
          onOpenChange={() => setUploadFor(null)}
        />
      ) : null}
    </div>
  );
}
