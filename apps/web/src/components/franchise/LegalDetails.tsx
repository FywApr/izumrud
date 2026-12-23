import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  type FranchiseContactPerson,
  type FranchiseLicense,
  type FranchiseProfileView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FileInput } from '@/components/common/FileInput';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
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
import { franchiseApi } from '@/shared/api/franchise-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatBytes, saveBlob } from '@/shared/lib/files';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { RatesMissingBanner } from './royalty/RatesMissingBanner';
import { franchiseKeys } from './franchise-queries';
import { InfoRow } from './FranchiseBits';
import { actionErrorMessage, nullIfEmpty, PHONE_RE } from './franchise-utils';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FILE = 20 * 1024 * 1024;

function ContactView({ c }: { c: FranchiseContactPerson }) {
  return (
    <>
      <span className="font-medium">{c.fullName}</span>
      {[c.position, c.phone, c.email].filter(Boolean).map((v) => (
        <span key={v} className="text-muted-foreground">
          {' · '}
          {v}
        </span>
      ))}
    </>
  );
}

interface FormValues {
  bankName: string;
  bik: string;
  iban: string;
  kbe: string;
  licenses: { name: string; number: string; issuedAt: string; validUntil: string }[];
  headFullName: string;
  headPosition: string;
  headPhone: string;
  headEmail: string;
  contacts: { fullName: string; position: string; phone: string; email: string }[];
}

function LegalDetailsDialog({
  profile,
  onOpenChange,
}: {
  profile: FranchiseProfileView;
  onOpenChange: (o: boolean) => void;
}) {
  const g = useMessages().fg.legal;
  const common = useMessages().fr.common;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => {
    const opt = (max: number) => z.string().trim().max(max);
    const phone = z
      .string()
      .trim()
      .refine((v) => v === '' || PHONE_RE.test(v), g.phoneInvalid);
    const email = z
      .string()
      .trim()
      .max(255)
      .refine((v) => v === '' || EMAIL_RE.test(v), g.emailInvalid);
    const date = z
      .string()
      .trim()
      .refine((v) => v === '' || DATE_RE.test(v), g.dateInvalid);
    return z
      .object({
        bankName: opt(255),
        bik: opt(11),
        iban: opt(34),
        kbe: opt(4),
        licenses: z.array(
          z.object({
            name: z.string().trim().min(1, g.required).max(255),
            number: opt(100),
            issuedAt: date,
            validUntil: date,
          }),
        ),
        headFullName: opt(200),
        headPosition: opt(120),
        headPhone: phone,
        headEmail: email,
        contacts: z.array(
          z.object({
            fullName: z.string().trim().min(1, g.required).max(200),
            position: opt(120),
            phone,
            email,
          }),
        ),
      })
      .superRefine((v, ctx) => {
        const any = v.bankName || v.bik || v.iban || v.kbe;
        if (!any) return;
        if (!v.bankName) ctx.addIssue({ code: 'custom', path: ['bankName'], message: g.required });
        if (!/^[A-Z0-9]{8,11}$/.test(v.bik))
          ctx.addIssue({ code: 'custom', path: ['bik'], message: g.bikInvalid });
        if (!/^[A-Z]{2}[0-9A-Z]{14,32}$/.test(v.iban))
          ctx.addIssue({ code: 'custom', path: ['iban'], message: g.ibanInvalid });
      })
      .superRefine((v, ctx) => {
        if ((v.headPosition || v.headPhone || v.headEmail) && !v.headFullName)
          ctx.addIssue({ code: 'custom', path: ['headFullName'], message: g.required });
      });
  }, [g]);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      bankName: profile.bank?.bankName ?? '',
      bik: profile.bank?.bik ?? '',
      iban: profile.bank?.iban ?? '',
      kbe: profile.bank?.kbe ?? '',
      licenses: profile.licenses.map((l) => ({
        name: l.name,
        number: l.number ?? '',
        issuedAt: l.issuedAt?.slice(0, 10) ?? '',
        validUntil: l.validUntil?.slice(0, 10) ?? '',
      })),
      headFullName: profile.head?.fullName ?? '',
      headPosition: profile.head?.position ?? '',
      headPhone: profile.head?.phone ?? '',
      headEmail: profile.head?.email ?? '',
      contacts: profile.contacts.map((c) => ({
        fullName: c.fullName,
        position: c.position ?? '',
        phone: c.phone ?? '',
        email: c.email ?? '',
      })),
    },
  });
  const licenses = useFieldArray({ control: form.control, name: 'licenses' });
  const contacts = useFieldArray({ control: form.control, name: 'contacts' });
  const errors = form.formState.errors;
  const mutation = useMutation({
    mutationFn: (v: FormValues) =>
      franchiseApi.updateOrganization(profile.organizationId, {
        bank: v.bankName
          ? {
              bankName: v.bankName.trim(),
              bik: v.bik.trim(),
              iban: v.iban.trim(),
              kbe: nullIfEmpty(v.kbe),
            }
          : null,
        licenses: v.licenses.map((l): FranchiseLicense => ({
          name: l.name.trim(),
          number: nullIfEmpty(l.number),
          issuedAt: nullIfEmpty(l.issuedAt),
          validUntil: nullIfEmpty(l.validUntil),
        })),
        head: v.headFullName
          ? {
              fullName: v.headFullName.trim(),
              position: nullIfEmpty(v.headPosition),
              phone: nullIfEmpty(v.headPhone),
              email: nullIfEmpty(v.headEmail),
            }
          : null,
        contacts: v.contacts.map((c): FranchiseContactPerson => ({
          fullName: c.fullName.trim(),
          position: nullIfEmpty(c.position),
          phone: nullIfEmpty(c.phone),
          email: nullIfEmpty(c.email),
        })),
      }),
    onSuccess: (saved) => {
      toast.success(g.saved);
      qc.setQueryData(franchiseKeys.organization(profile.organizationId), saved);
      void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, common.saveFailed)),
  });
  const upper = (name: 'bik' | 'iban') =>
    form.register(name, {
      onChange: (e) =>
        form.setValue(name, String(e.target.value).toUpperCase().replace(/\s+/g, '')),
    });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{g.editTitle}</DialogTitle>
          <DialogDescription>{g.editDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-5"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">{g.bankTitle}</legend>
            <FormField label={g.bankName} error={errors.bankName} className="sm:col-span-2">
              <Input autoComplete="off" {...form.register('bankName')} />
            </FormField>
            <FormField label={g.bik} error={errors.bik}>
              <Input autoComplete="off" {...upper('bik')} />
            </FormField>
            <FormField label={g.kbe} error={errors.kbe}>
              <Input autoComplete="off" maxLength={4} {...form.register('kbe')} />
            </FormField>
            <FormField label={g.iban} error={errors.iban} className="sm:col-span-2">
              <Input autoComplete="off" {...upper('iban')} />
            </FormField>
            <p className="text-xs text-muted-foreground sm:col-span-2">{g.bankClear}</p>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-semibold">{g.licensesTitle}</legend>
            {licenses.fields.map((f, i) => (
              <div key={f.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                <FormField
                  label={g.licenseName}
                  required
                  error={errors.licenses?.[i]?.name}
                  className="sm:col-span-2"
                >
                  <Input autoComplete="off" {...form.register(`licenses.${i}.name`)} />
                </FormField>
                <FormField label={g.licenseNumber} error={errors.licenses?.[i]?.number}>
                  <Input autoComplete="off" {...form.register(`licenses.${i}.number`)} />
                </FormField>
                <span className="hidden sm:block" />
                <FormField label={g.licenseIssued} error={errors.licenses?.[i]?.issuedAt}>
                  <ControlledDateField control={form.control} name={`licenses.${i}.issuedAt`} />
                </FormField>
                <FormField label={g.licenseValid} error={errors.licenses?.[i]?.validUntil}>
                  <ControlledDateField control={form.control} name={`licenses.${i}.validUntil`} />
                </FormField>
                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={g.removeLicense(i + 1)}
                    onClick={() => licenses.remove(i)}
                  >
                    <Trash2 aria-hidden />
                    {g.removeLicense(i + 1)}
                  </Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                licenses.append({ name: '', number: '', issuedAt: '', validUntil: '' })
              }
            >
              <Plus aria-hidden />
              {g.addLicense}
            </Button>
          </fieldset>

          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">{g.headTitle}</legend>
            <FormField label={g.headFullName} error={errors.headFullName} className="sm:col-span-2">
              <Input autoComplete="off" {...form.register('headFullName')} />
            </FormField>
            <FormField label={g.position} error={errors.headPosition}>
              <Input autoComplete="off" {...form.register('headPosition')} />
            </FormField>
            <FormField label={g.phone} error={errors.headPhone}>
              <Input type="tel" autoComplete="off" {...form.register('headPhone')} />
            </FormField>
            <FormField label={g.email} error={errors.headEmail} className="sm:col-span-2">
              <Input type="email" autoComplete="off" {...form.register('headEmail')} />
            </FormField>
            <p className="text-xs text-muted-foreground sm:col-span-2">{g.headClear}</p>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-semibold">{g.contactsTitle}</legend>
            {contacts.fields.map((f, i) => (
              <div key={f.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
                <FormField
                  label={g.contactName}
                  required
                  error={errors.contacts?.[i]?.fullName}
                  className="sm:col-span-2"
                >
                  <Input autoComplete="off" {...form.register(`contacts.${i}.fullName`)} />
                </FormField>
                <FormField label={g.position} error={errors.contacts?.[i]?.position}>
                  <Input autoComplete="off" {...form.register(`contacts.${i}.position`)} />
                </FormField>
                <FormField label={g.phone} error={errors.contacts?.[i]?.phone}>
                  <Input type="tel" autoComplete="off" {...form.register(`contacts.${i}.phone`)} />
                </FormField>
                <FormField
                  label={g.email}
                  error={errors.contacts?.[i]?.email}
                  className="sm:col-span-2"
                >
                  <Input
                    type="email"
                    autoComplete="off"
                    {...form.register(`contacts.${i}.email`)}
                  />
                </FormField>
                <div className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={g.removeContact(i + 1)}
                    onClick={() => contacts.remove(i)}
                  >
                    <Trash2 aria-hidden />
                    {g.removeContact(i + 1)}
                  </Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => contacts.append({ fullName: '', position: '', phone: '', email: '' })}
            >
              <Plus aria-hidden />
              {g.addContact}
            </Button>
          </fieldset>

          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {common.close ?? 'Закрыть'}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="legal-details-save">
              {mutation.isPending ? (common.saving ?? '…') : (common.save ?? 'Сохранить')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Банк, лицензии, руководитель и контакты (ТЗ 2.5.13). Для пользователей без права управления профилем банк/руководитель/контакты сервер не отдаёт. */
export function LegalDetailsPanel({ p }: { p: FranchiseProfileView }) {
  const g = useMessages().fg.legal;
  const { can } = useAuth();
  const canEdit = can(PERMISSIONS.FRANCHISE_PROFILE_MANAGE);
  const [open, setOpen] = useState(false);
  const hiddenForUser = !canEdit;
  const bank = p.bank;
  const noAccess = (
    <p className="text-sm text-muted-foreground" role="note">
      {g.noAccess}
    </p>
  );
  return (
    <>
      <section
        className="surface space-y-3 p-4 sm:p-5"
        aria-label={g.editTitle}
        data-testid="legal-details"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{g.editTitle}</h2>
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOpen(true)}
              data-testid="legal-details-edit"
            >
              <Pencil aria-hidden />
              {g.edit}
            </Button>
          ) : null}
        </div>
        <RatesMissingBanner organizationId={p.organizationId} organizationName={p.legalName} />
        <h3 className="text-sm font-semibold">{g.bankTitle}</h3>
        {bank ? (
          <dl className="divide-y">
            <InfoRow label={g.bankName}>{bank.bankName}</InfoRow>
            <InfoRow label={g.bik}>{bank.bik}</InfoRow>
            <InfoRow label={g.iban}>
              <span className="font-mono">{bank.iban}</span>
            </InfoRow>
            <InfoRow label={g.kbe}>{bank.kbe ?? '—'}</InfoRow>
          </dl>
        ) : hiddenForUser ? (
          noAccess
        ) : (
          <p className="text-sm text-muted-foreground">{g.notSet}</p>
        )}
        <h3 className="text-sm font-semibold">{g.licensesTitle}</h3>
        {p.licenses.length > 0 ? (
          <ul className="space-y-2 text-sm" data-testid="legal-licenses">
            {p.licenses.map((l, i) => (
              <li key={`${l.name}-${i}`} className="rounded-lg border px-3 py-1">
                <dl className="divide-y">
                  <InfoRow label={g.licenseName}>{l.name}</InfoRow>
                  <InfoRow label={g.licenseNumber}>{l.number ?? '—'}</InfoRow>
                  <InfoRow label={g.licenseIssued}>
                    {l.issuedAt ? formatDate(l.issuedAt) : '—'}
                  </InfoRow>
                  <InfoRow label={g.licenseValid}>
                    {l.validUntil ? formatDate(l.validUntil) : '—'}
                  </InfoRow>
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{g.none}</p>
        )}
        <h3 className="text-sm font-semibold">{g.headTitle}</h3>
        {p.head ? (
          <dl className="divide-y" data-testid="legal-head">
            <InfoRow label={g.headFullName}>{p.head.fullName}</InfoRow>
            <InfoRow label={g.position}>{p.head.position ?? '—'}</InfoRow>
            <InfoRow label={g.phone}>{p.head.phone ?? '—'}</InfoRow>
            <InfoRow label={g.email}>{p.head.email ?? '—'}</InfoRow>
          </dl>
        ) : hiddenForUser ? (
          noAccess
        ) : (
          <p className="text-sm text-muted-foreground">{g.notSet}</p>
        )}
        <h3 className="text-sm font-semibold">{g.contactsTitle}</h3>
        {p.contacts.length > 0 ? (
          <ul className="divide-y text-sm">
            {p.contacts.map((c, i) => (
              <li key={`${c.fullName}-${i}`} className="py-2">
                <ContactView c={c} />
              </li>
            ))}
          </ul>
        ) : hiddenForUser ? (
          noAccess
        ) : (
          <p className="text-sm text-muted-foreground">{g.none}</p>
        )}
      </section>
      {open ? <LegalDetailsDialog profile={p} onOpenChange={setOpen} /> : null}
    </>
  );
}

/** Документы организации: загрузка, список, скачивание, удаление + документы заявки (только чтение). */
export function OrganizationDocumentsPanel({ organizationId }: { organizationId: string }) {
  const t = useMessages().fg.docs;
  const kinds = useMessages().fr.wizard.documents.kinds;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.FRANCHISE_PROFILE_MANAGE);
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const key = ['franchise', 'organization', organizationId, 'documents'] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => franchiseApi.listOrganizationDocuments(organizationId),
  });
  const upload = useMutation({
    mutationFn: (f: File) => franchiseApi.uploadOrganizationDocument(organizationId, f),
    onSuccess: async () => {
      toast.success(t.uploaded);
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setError(actionErrorMessage(e, t.uploadFailed)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => franchiseApi.removeOrganizationDocument(organizationId, id),
    onSuccess: async () => {
      toast.success(t.deleted);
      await qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setError(actionErrorMessage(e, t.uploadFailed)),
  });
  const download = async (fetcher: () => Promise<Blob>, name: string) => {
    setError(null);
    try {
      saveBlob(await fetcher(), name);
    } catch (e) {
      setError(actionErrorMessage(e, t.downloadFailed));
    }
  };
  const submit = () => {
    setError(null);
    if (!file) return setError(t.chooseFile);
    if (file.size > MAX_FILE) return setError(t.tooLarge);
    upload.mutate(file);
  };
  return (
    <section
      className="surface space-y-3 p-4 sm:p-5"
      aria-label={t.title}
      data-testid="org-documents"
    >
      <h2 className="text-base font-semibold">{t.title}</h2>
      <p className="text-xs text-muted-foreground">{t.hint}</p>
      {canManage ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <FileInput
              aria-label={t.fileLabel}
              data-testid="org-document-input"
              inputRef={inputRef}
              value={file}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={upload.isPending}
            onClick={submit}
            data-testid="org-document-upload"
          >
            {upload.isPending ? t.uploading : t.upload}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {query.isLoading ? <LoadingSkeleton variant="table" rows={2} /> : null}
      {query.isError ? (
        <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
      ) : null}
      {query.data ? (
        <>
          {query.data.documents.length === 0 ? (
            <EmptyState title={t.empty} className="py-6" />
          ) : (
            <ul className="divide-y rounded-lg border" data-testid="org-documents-list">
              {query.data.documents.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium break-all">{d.originalName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(d.sizeBytes)} · {formatDateTime(d.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t.downloadLabel(d.originalName)}
                      onClick={() =>
                        void download(
                          () => franchiseApi.downloadOrganizationDocument(organizationId, d.id),
                          d.originalName,
                        )
                      }
                    >
                      <Download aria-hidden />
                      {t.download}
                    </Button>
                    {canManage ? (
                      <ConfirmDialog
                        destructive
                        title={t.deleteTitle}
                        description={t.deleteText(d.originalName)}
                        confirmLabel={t.delete}
                        onConfirm={async () => {
                          try {
                            await remove.mutateAsync(d.id);
                          } catch {
                            // ошибка показана выше
                          }
                        }}
                        trigger={
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={t.deleteLabel(d.originalName)}
                          >
                            <Trash2 aria-hidden />
                            {t.delete}
                          </Button>
                        }
                      />
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <h3 className="pt-2 text-sm font-semibold">{t.applicationTitle}</h3>
          <p className="text-xs text-muted-foreground">{t.applicationHint}</p>
          {query.data.applicationDocuments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.applicationEmpty}</p>
          ) : (
            <ul className="divide-y rounded-lg border" data-testid="application-documents-list">
              {query.data.applicationDocuments.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium break-all">{d.originalName}</p>
                    <p className="text-xs text-muted-foreground">
                      {kinds[d.kind]} · {formatBytes(d.sizeBytes)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={t.downloadLabel(d.originalName)}
                    onClick={() =>
                      void download(
                        () => franchiseApi.downloadApplicationDocument(organizationId, d.id),
                        d.originalName,
                      )
                    }
                  >
                    <Download aria-hidden />
                    {t.download}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}
