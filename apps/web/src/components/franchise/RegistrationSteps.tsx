import { FileInput } from '@/components/common/FileInput';
import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import {
  FRANCHISE_DOCUMENT_KINDS,
  FRANCHISE_LEGAL_FORM_LABELS,
  FRANCHISE_LEGAL_FORMS,
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  type FranchiseDocumentKind,
  type FranchiseRegistrationDocumentView,
  type FranchiseRegistrationStatus,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import {
  Controller,
  get,
  useFieldArray,
  useFormContext,
  useWatch,
  type FieldError,
  type Path,
} from 'react-hook-form';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { franchiseApi } from '@/shared/api/franchise-api';
import { useMessages } from '@/shared/i18n';
import { formatBytes } from '@/shared/lib/files';
import { saveBlob } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';
import { franchiseKeys, usePackageVersions } from './franchise-queries';
import { actionErrorMessage, royaltyBrief } from './franchise-utils';
import { emptyBranch, emptyContact, emptyLicense, type WizardValues } from './registration-schemas';
import type { FranchisePackageView } from '@izumrud/shared';

/** Ошибка поля формы по строковому пути. */
function useErr() {
  const {
    formState: { errors },
  } = useFormContext<WizardValues>();
  return (path: string) => get(errors, path) as FieldError | undefined;
}

function TextField({
  name,
  label,
  required,
  description,
  type = 'text',
  autoComplete,
  inputMode,
  className,
}: {
  name: string;
  label: string;
  required?: boolean;
  description?: ReactNode;
  type?: string;
  autoComplete?: string;
  inputMode?: 'numeric' | 'tel' | 'email' | 'text';
  className?: string;
}) {
  const { register, control } = useFormContext<WizardValues>();
  const err = useErr();
  return (
    <FormField
      label={label}
      required={required}
      error={err(name)}
      description={description}
      className={className}
    >
      {type === 'date' ? (
        <ControlledDateField control={control} name={name as Path<WizardValues>} />
      ) : (
        <Input
          type={type}
          autoComplete={autoComplete ?? 'off'}
          inputMode={inputMode}
          {...register(name as Path<WizardValues>)}
        />
      )}
    </FormField>
  );
}

const grid = 'grid gap-4 sm:grid-cols-2';

export function CompanyStep() {
  const m = useMessages().fr.wizard;
  const { control } = useFormContext<WizardValues>();
  const err = useErr();
  return (
    <div className={grid}>
      <FormField label={m.fields.legalForm} required error={err('company.legalForm')}>
        <Controller
          control={control}
          name="company.legalForm"
          render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                aria-label={m.fields.legalForm}
                className="w-full"
                onBlur={field.onBlur}
              >
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {FRANCHISE_LEGAL_FORMS.map((f) => (
                  <SelectItem key={f} value={f}>
                    {FRANCHISE_LEGAL_FORM_LABELS[f]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </FormField>
      <TextField
        name="company.bin"
        label={m.fields.bin}
        required
        inputMode="numeric"
        description={m.fields.binHint}
      />
      <TextField
        className="sm:col-span-2"
        name="company.legalName"
        label={m.fields.legalName}
        required
      />
    </div>
  );
}

export function AddressStep() {
  const m = useMessages().fr.wizard;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{m.addressStepNote}</p>
      <div className={grid}>
        <TextField name="address.city" label={m.fields.city} autoComplete="address-level2" />
        <TextField name="address.phone" label={m.fields.phone} type="tel" inputMode="tel" />
        <TextField
          className="sm:col-span-2"
          name="address.address"
          label={m.fields.legalAddress}
          autoComplete="street-address"
        />
      </div>
    </div>
  );
}

function ContactFields({ prefix }: { prefix: string }) {
  const m = useMessages().fr.wizard;
  return (
    <div className={grid}>
      <TextField name={`${prefix}.fullName`} label={m.fields.fullName} required />
      <TextField name={`${prefix}.position`} label={m.fields.position} />
      <TextField name={`${prefix}.phone`} label={m.fields.phone} type="tel" inputMode="tel" />
      <TextField name={`${prefix}.email`} label={m.fields.email} type="email" inputMode="email" />
    </div>
  );
}

export function HeadStep() {
  return <ContactFields prefix="head" />;
}

/** Блок повторяемой группы полей с кнопкой удаления; заголовок группы — для скринридеров и ориентира. */
function RepeatCard({
  title,
  removeLabel,
  onRemove,
  readOnly,
  children,
}: {
  title: string;
  removeLabel: string;
  onRemove: () => void;
  readOnly: boolean;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-lg border p-3 sm:p-4" aria-label={title}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {readOnly ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemove}
            aria-label={`${removeLabel}: ${title}`}
          >
            <Trash2 aria-hidden />
            <span className="hidden sm:inline">{removeLabel}</span>
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

export function ContactsStep({ readOnly }: { readOnly: boolean }) {
  const m = useMessages().fr.wizard;
  const { control } = useFormContext<WizardValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'contacts' });
  const err = useErr();
  const rootError = err('contacts')?.message ?? err('contacts.root')?.message;
  return (
    <div className="space-y-3">
      {fields.map((f, i) => (
        <RepeatCard
          key={f.id}
          title={`${m.contacts.item} ${i + 1}`}
          removeLabel={m.contacts.remove}
          onRemove={() => remove(i)}
          readOnly={readOnly}
        >
          <ContactFields prefix={`contacts.${i}`} />
        </RepeatCard>
      ))}
      {rootError ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {rootError}
        </p>
      ) : null}
      {readOnly ? null : (
        <Button type="button" variant="outline" onClick={() => append(emptyContact())}>
          <Plus aria-hidden />
          {m.contacts.add}
        </Button>
      )}
    </div>
  );
}

export function BranchesStep({ readOnly }: { readOnly: boolean }) {
  const m = useMessages().fr.wizard;
  const { control } = useFormContext<WizardValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'branches' });
  const err = useErr();
  const rootError = err('branches')?.message ?? err('branches.root')?.message;
  return (
    <div className="space-y-3">
      {fields.map((f, i) => (
        <RepeatCard
          key={f.id}
          title={`${m.branches.item} ${i + 1}`}
          removeLabel={m.branches.remove}
          onRemove={() => remove(i)}
          readOnly={readOnly}
        >
          <div className={grid}>
            <TextField name={`branches.${i}.name`} label={m.fields.branchName} required />
            <TextField name={`branches.${i}.city`} label={m.fields.city} required />
            <TextField
              className="sm:col-span-2"
              name={`branches.${i}.address`}
              label={m.fields.branchAddress}
              required
            />
            <TextField
              name={`branches.${i}.phone`}
              label={m.fields.phone}
              type="tel"
              inputMode="tel"
            />
            <TextField name={`branches.${i}.timeZone`} label={m.fields.timeZone} />
          </div>
        </RepeatCard>
      ))}
      {rootError ? (
        <p role="alert" className="text-xs font-medium text-destructive">
          {rootError}
        </p>
      ) : null}
      {readOnly ? null : (
        <Button type="button" variant="outline" onClick={() => append(emptyBranch())}>
          <Plus aria-hidden />
          {m.branches.add}
        </Button>
      )}
    </div>
  );
}

export function BankStep() {
  const m = useMessages().fr.wizard;
  return (
    <div className={grid}>
      <TextField
        className="sm:col-span-2"
        name="bank.bankName"
        label={m.fields.bankName}
        required
      />
      <TextField name="bank.bik" label={m.fields.bik} required />
      <TextField name="bank.kbe" label={m.fields.kbe} />
      <TextField className="sm:col-span-2" name="bank.iban" label={m.fields.iban} required />
    </div>
  );
}

export function LicensesStep({ readOnly }: { readOnly: boolean }) {
  const m = useMessages().fr.wizard;
  const { control } = useFormContext<WizardValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'licenses' });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{m.licenses.optional}</p>
      {fields.map((f, i) => (
        <RepeatCard
          key={f.id}
          title={`${m.licenses.item} ${i + 1}`}
          removeLabel={m.licenses.remove}
          onRemove={() => remove(i)}
          readOnly={readOnly}
        >
          <div className={grid}>
            <TextField name={`licenses.${i}.name`} label={m.fields.licenseName} required />
            <TextField name={`licenses.${i}.number`} label={m.fields.licenseNumber} />
            <TextField name={`licenses.${i}.issuedAt`} label={m.fields.issuedAt} type="date" />
            <TextField name={`licenses.${i}.validUntil`} label={m.fields.validUntil} type="date" />
          </div>
        </RepeatCard>
      ))}
      {readOnly ? null : (
        <Button type="button" variant="outline" onClick={() => append(emptyLicense())}>
          <Plus aria-hidden />
          {m.licenses.add}
        </Button>
      )}
    </div>
  );
}

export function PackageStep({
  packages,
  packagesLoading,
  packagesError,
  onRetry,
}: {
  packages: FranchisePackageView[] | undefined;
  packagesLoading: boolean;
  packagesError: unknown;
  onRetry: () => void;
}) {
  const m = useMessages().fr.wizard;
  const { control, setValue } = useFormContext<WizardValues>();
  const err = useErr();
  const packageId = useWatch({ control, name: 'package.packageId' });
  const versions = usePackageVersions(packageId || undefined);
  if (packagesLoading) return <LoadingSkeleton variant="card" />;
  if (packagesError) return <ErrorState error={packagesError} onRetry={onRetry} />;
  if (!packages || packages.length === 0) {
    return <EmptyState title={m.noPackages} />;
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{m.packageStepNote}</p>
      <div className={grid}>
        <FormField label={m.fields.package}>
          <Controller
            control={control}
            name="package.packageId"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={(v) => {
                  field.onChange(v);
                  setValue('package.versionId', '', { shouldDirty: true });
                }}
              >
                <SelectTrigger aria-label={m.fields.package} className="w-full">
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {packages.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label={m.fields.version} required error={err('package.versionId')}>
          <Controller
            control={control}
            name="package.versionId"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={!packageId || versions.isLoading}
              >
                <SelectTrigger
                  aria-label={m.fields.version}
                  className="w-full"
                  onBlur={field.onBlur}
                >
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {(versions.data ?? []).map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {`${m.fields.version} ${v.version} · ${royaltyBrief(v)}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <TextField name="package.contractNumber" label={m.fields.contractNumber} />
        <TextField name="package.contractDate" label={m.fields.contractDate} type="date" />
      </div>
      {versions.error ? (
        <ErrorState error={versions.error} onRetry={() => void versions.refetch()} />
      ) : null}
      {versions.data && versions.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.noVersions}</p>
      ) : null}
    </div>
  );
}

const ALLOWED = new Set<string>(ALLOWED_UPLOAD_MIME_TYPES);

/** Документы для проверки (приватное хранилище; скачивание — через API с авторизацией). */
export function DocumentsStep({
  registrationId,
  status,
  canManage,
}: {
  registrationId: string | undefined;
  status: FranchiseRegistrationStatus | undefined;
  canManage: boolean;
}) {
  const m = useMessages().fr.wizard;
  const t = m.documents;
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<FranchiseDocumentKind>('REGISTRATION_CERTIFICATE');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const docs = useQuery({
    queryKey: franchiseKeys.documents(registrationId ?? ''),
    queryFn: () => franchiseApi.listDocuments(registrationId!),
    enabled: Boolean(registrationId),
  });
  const upload = useMutation({
    mutationFn: () => franchiseApi.uploadDocument(registrationId!, kind, file!),
    onSuccess: () => {
      toast.success(t.uploaded);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      void qc.invalidateQueries({ queryKey: franchiseKeys.documents(registrationId!) });
      void qc.invalidateQueries({ queryKey: franchiseKeys.application(registrationId!) });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.uploadFailed)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => franchiseApi.removeDocument(registrationId!, id),
    onSuccess: () => {
      toast.success(t.removed);
      void qc.invalidateQueries({ queryKey: franchiseKeys.documents(registrationId!) });
      void qc.invalidateQueries({ queryKey: franchiseKeys.application(registrationId!) });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.removeFailed)),
  });
  const [downloading, setDownloading] = useState<string | null>(null);
  const submitUpload = () => {
    if (!file) return setFileError(t.chooseFile);
    if (!fileError) upload.mutate();
  };

  if (!registrationId) return <EmptyState title={m.createFirst} />;

  const closed = status === 'APPROVED' || status === 'REJECTED';
  const canUpload = canManage && !closed;
  const canRemove = canManage && status === 'DRAFT';

  const download = async (d: FranchiseRegistrationDocumentView) => {
    setDownloading(d.id);
    try {
      saveBlob(await franchiseApi.downloadDocument(registrationId, d.id), d.originalName);
    } catch (e) {
      toast.error(actionErrorMessage(e, t.downloadFailed));
    } finally {
      setDownloading(null);
    }
  };

  const onFile = (f: File | null) => {
    setFile(f);
    if (!f) return setFileError(null);
    if (!ALLOWED.has(f.type)) return setFileError(t.badType);
    if (f.size > MAX_UPLOAD_BYTES) return setFileError(t.tooBig);
    setFileError(null);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t.note}</p>
      {canUpload ? (
        // Не <form>: блок находится внутри формы мастера, а вложенные формы браузер отправляет нативно (GET с перезагрузкой).
        <div
          role="group"
          aria-label={t.upload}
          className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[14rem_1fr_auto] sm:items-end"
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              e.target instanceof HTMLInputElement &&
              e.target.type !== 'file'
            ) {
              e.preventDefault();
              submitUpload();
            }
          }}
        >
          <FormField label={t.kind}>
            <Select value={kind} onValueChange={(v) => setKind(v as FranchiseDocumentKind)}>
              <SelectTrigger aria-label={t.kind} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FRANCHISE_DOCUMENT_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {t.kinds[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t.file} error={fileError ?? undefined}>
            <FileInput
              inputRef={fileRef}
              value={file}
              accept={ALLOWED_UPLOAD_MIME_TYPES.join(',')}
              onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            />
          </FormField>
          <Button type="button" disabled={upload.isPending} onClick={submitUpload}>
            <Upload aria-hidden />
            {upload.isPending ? t.uploading : t.upload}
          </Button>
        </div>
      ) : null}
      {docs.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : docs.error ? (
        <ErrorState error={docs.error} title={t.loadError} onRetry={() => void docs.refetch()} />
      ) : docs.data && docs.data.length > 0 ? (
        <ul className="divide-y rounded-lg border" aria-label={t.title}>
          {docs.data.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.originalName}</p>
                <p className="text-xs text-muted-foreground">
                  {t.kinds[d.kind]} · {formatBytes(d.sizeBytes)} · {formatDateTime(d.createdAt)}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={downloading === d.id}
                onClick={() => void download(d)}
                aria-label={`${t.download}: ${d.originalName}`}
              >
                <Download aria-hidden />
                {t.download}
              </Button>
              {canRemove ? (
                <ConfirmDialog
                  destructive
                  title={`${t.remove}: ${d.originalName}`}
                  confirmLabel={t.remove}
                  onConfirm={() => remove.mutateAsync(d.id).catch(() => undefined)}
                  trigger={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`${t.remove}: ${d.originalName}`}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t.empty} />
      )}
      {!canRemove && docs.data && docs.data.length > 0 ? (
        <p className="text-xs text-muted-foreground">{t.removeDraftOnly}</p>
      ) : null}
    </div>
  );
}
