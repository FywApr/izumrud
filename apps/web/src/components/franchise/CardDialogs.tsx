import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  FRANCHISE_LEGAL_FORM_LABELS,
  FRANCHISE_LEGAL_FORMS,
  FRANCHISE_STATUS_LABELS,
  FRANCHISE_STATUSES,
  type FranchiseProfileView,
  type FranchiseStatus,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/common/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { franchiseApi, type ProfileUpdateInput } from '@/shared/api/franchise-api';
import { useMessages } from '@/shared/i18n';
import { franchiseKeys, usePackages, usePackageVersions } from './franchise-queries';
import { actionErrorMessage, BIN_RE, nullIfEmpty, PHONE_RE, royaltyBrief } from './franchise-utils';

const NO_RESPONSIBLE = '__none__';
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

function useInvalidateOrg(organizationId: string) {
  const qc = useQueryClient();
  return (profile?: FranchiseProfileView) => {
    if (profile) qc.setQueryData(franchiseKeys.organization(organizationId), profile);
    void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
    void qc.invalidateQueries({ queryKey: franchiseKeys.organization(organizationId) });
  };
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  ) : null;
}

/** Смена статуса Активен/Приостановлен/Архив с обязательной причиной; пишется в историю статусов. */
export function StatusDialog({
  profile,
  onOpenChange,
}: {
  profile: FranchiseProfileView;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().fr;
  const t = m.card.statusDialog;
  const refresh = useInvalidateOrg(profile.organizationId);
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        status: z.enum(FRANCHISE_STATUSES).refine((s) => s !== profile.status, t.same),
        reason: z.string().trim().min(1, m.common.reasonRequired).max(2000),
      }),
    [profile.status, t.same, m.common.reasonRequired],
  );
  type Values = z.infer<typeof schema>;
  const options = FRANCHISE_STATUSES.filter((s) => s !== profile.status);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { status: options[0] as FranchiseStatus, reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) => franchiseApi.changeStatus(profile.organizationId, v),
    onSuccess: (saved) => {
      toast.success(t.changed);
      refresh(saved);
      void qc.invalidateQueries({ queryKey: franchiseKeys.statusHistory(profile.organizationId) });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.newStatus} required error={form.formState.errors.status}>
            <Controller
              control={form.control}
              name="status"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger aria-label={t.newStatus} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {options.map((s) => (
                      <SelectItem key={s} value={s}>
                        {FRANCHISE_STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={m.common.reason} required error={form.formState.errors.reason}>
            <Textarea rows={3} {...form.register('reason')} />
          </FormField>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {m.common.close}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="status-confirm">
              {t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ProfileValues {
  legalForm: 'TOO' | 'IP';
  legalName: string;
  bin: string;
  city: string;
  address: string;
  phone: string;
  workingHours: string;
  responsibleAdminUserId: string;
  territory: string;
  exclusiveZone: boolean;
  contractNumber: string;
  contractDate: string;
}

/** Редактирование юридических данных или договора (раздел выбирается параметром; уходят только поля раздела). */
export function ProfileEditDialog({
  profile,
  section,
  networkScope = true,
  onOpenChange,
}: {
  profile: FranchiseProfileView;
  section: 'legal' | 'contract';
  /** БИН, договор, территория и эксклюзивность меняет только сеть (сервер вернёт 403 организации). */
  networkScope?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().fr;
  const t = m.card;
  const w = m.wizard;
  const refresh = useInvalidateOrg(profile.organizationId);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        legalForm: z.enum(FRANCHISE_LEGAL_FORMS),
        legalName: z.string().trim().min(1, m.common.required).max(255),
        bin: z.string().trim().regex(BIN_RE, w.errors.bin),
        city: z.string().trim().max(120),
        address: z.string().trim().max(500),
        phone: z
          .string()
          .trim()
          .refine((v) => v === '' || PHONE_RE.test(v), m.common.phoneInvalid),
        workingHours: z.string().trim().max(255),
        responsibleAdminUserId: z.string(),
        territory: z.string().trim().max(2000),
        exclusiveZone: z.boolean(),
        contractNumber: z.string().trim().max(100),
        contractDate: z
          .string()
          .trim()
          .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), w.errors.date),
      }),
    [m.common.required, m.common.phoneInvalid, w.errors.bin, w.errors.date],
  );
  const form = useForm<ProfileValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      legalForm: profile.legalForm,
      legalName: profile.legalName,
      bin: profile.bin,
      city: profile.city ?? '',
      address: profile.address ?? '',
      phone: profile.phone ?? '',
      workingHours: profile.workingHours ?? '',
      responsibleAdminUserId: profile.responsibleAdminUserId ?? NO_RESPONSIBLE,
      territory: profile.territory ?? '',
      exclusiveZone: profile.exclusiveZone,
      contractNumber: profile.contractNumber ?? '',
      contractDate: day(profile.contractDate),
    },
  });
  const errors = form.formState.errors;
  const candidates = useQuery({
    queryKey: ['franchise', 'organization', profile.organizationId, 'responsible-candidates'],
    queryFn: () => franchiseApi.responsibleCandidates(profile.organizationId),
    enabled: section === 'legal',
  });
  const mutation = useMutation({
    mutationFn: (v: ProfileValues) => {
      const body: ProfileUpdateInput =
        section === 'legal'
          ? {
              legalForm: v.legalForm,
              legalName: v.legalName,
              ...(networkScope ? { bin: v.bin } : {}),
              city: nullIfEmpty(v.city),
              address: nullIfEmpty(v.address),
              phone: nullIfEmpty(v.phone),
              workingHours: nullIfEmpty(v.workingHours),
              responsibleAdminUserId:
                v.responsibleAdminUserId === NO_RESPONSIBLE ? null : v.responsibleAdminUserId,
              ...(networkScope
                ? { territory: nullIfEmpty(v.territory), exclusiveZone: v.exclusiveZone }
                : {}),
            }
          : {
              contractNumber: nullIfEmpty(v.contractNumber),
              contractDate: nullIfEmpty(v.contractDate),
            };
      return franchiseApi.updateOrganization(profile.organizationId, body);
    },
    onSuccess: (saved) => {
      toast.success(m.common.saved);
      refresh(saved);
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {section === 'legal' ? t.legal.editTitle : t.contract.editTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">{profile.organizationName}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          {section === 'legal' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={w.fields.legalForm} required error={errors.legalForm}>
                <Controller
                  control={form.control}
                  name="legalForm"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger aria-label={w.fields.legalForm} className="w-full">
                        <SelectValue />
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
              <FormField
                label={w.fields.bin}
                required
                error={errors.bin}
                description={networkScope ? w.fields.binHint : t.legal.networkOnlyHint}
              >
                <Input
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={!networkScope}
                  {...form.register('bin')}
                />
              </FormField>
              <FormField
                label={w.fields.legalName}
                required
                error={errors.legalName}
                className="sm:col-span-2"
              >
                <Input autoComplete="off" {...form.register('legalName')} />
              </FormField>
              <FormField label={w.fields.city} error={errors.city}>
                <Input autoComplete="off" {...form.register('city')} />
              </FormField>
              <FormField label={w.fields.phone} error={errors.phone}>
                <Input type="tel" inputMode="tel" autoComplete="off" {...form.register('phone')} />
              </FormField>
              <FormField
                label={w.fields.legalAddress}
                error={errors.address}
                className="sm:col-span-2"
              >
                <Input autoComplete="off" {...form.register('address')} />
              </FormField>
              <FormField
                label={t.legal.workingHours}
                error={errors.workingHours}
                description={t.legal.workingHoursHint}
                className="sm:col-span-2"
              >
                <Input autoComplete="off" maxLength={255} {...form.register('workingHours')} />
              </FormField>
              <FormField
                label={t.legal.responsible}
                error={errors.responsibleAdminUserId}
                className="sm:col-span-2"
              >
                <Controller
                  control={form.control}
                  name="responsibleAdminUserId"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={candidates.isLoading}
                    >
                      <SelectTrigger aria-label={t.legal.responsible} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_RESPONSIBLE}>{t.legal.responsibleNone}</SelectItem>
                        {(candidates.data ?? []).map((c) => (
                          <SelectItem key={c.userId} value={c.userId}>
                            {c.fullName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </FormField>
              {candidates.isError ? (
                <p role="alert" className="text-xs text-destructive sm:col-span-2">
                  {t.legal.responsibleLoadError}
                </p>
              ) : null}
              <FormField
                label={t.legal.territory}
                error={errors.territory}
                description={networkScope ? undefined : t.legal.networkOnlyHint}
                className="sm:col-span-2"
              >
                <Textarea rows={2} disabled={!networkScope} {...form.register('territory')} />
              </FormField>
              <div className="flex items-center gap-2 sm:col-span-2">
                <Controller
                  control={form.control}
                  name="exclusiveZone"
                  render={({ field }) => (
                    <Checkbox
                      id="profile-exclusive"
                      disabled={!networkScope}
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  )}
                />
                <Label htmlFor="profile-exclusive">{t.legal.exclusive}</Label>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {networkScope ? null : (
                <p className="text-xs text-muted-foreground sm:col-span-2" role="note">
                  {t.legal.networkOnlyHint}
                </p>
              )}
              <FormField label={w.fields.contractNumber} error={errors.contractNumber}>
                <Input
                  autoComplete="off"
                  disabled={!networkScope}
                  {...form.register('contractNumber')}
                />
              </FormField>
              <FormField label={w.fields.contractDate} error={errors.contractDate}>
                <ControlledDateField
                  control={form.control}
                  name="contractDate"
                  disabled={!networkScope}
                />
              </FormField>
            </div>
          )}
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {m.common.close}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="profile-save">
              {mutation.isPending ? m.common.saving : m.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Назначение версии пакета организации (действует сразу, история сохраняется). */
export function AssignPackageDialog({
  organizationId,
  currentVersionId,
  onOpenChange,
}: {
  organizationId: string;
  currentVersionId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const m = useMessages().fr;
  const t = m.card.contract;
  const qc = useQueryClient();
  const packages = usePackages();
  const [packageId, setPackageId] = useState('');
  const [versionId, setVersionId] = useState('');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versions = usePackageVersions(packageId || undefined);
  const mutation = useMutation({
    mutationFn: () =>
      franchiseApi.assignPackage(organizationId, {
        packageVersionId: versionId,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success(t.assigned);
      void qc.invalidateQueries({ queryKey: franchiseKeys.orgPackage(organizationId) });
      void qc.invalidateQueries({ queryKey: franchiseKeys.organization(organizationId) });
      void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, m.common.saveFailed)),
  });
  const versionError = touched && !versionId ? m.wizard.errors.packageRequired : undefined;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.assignTitle}</DialogTitle>
          <DialogDescription>{t.assignNote}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            setError(null);
            if (versionId) mutation.mutate();
          }}
        >
          <FormField label={m.wizard.fields.package}>
            <Select
              value={packageId}
              onValueChange={(v) => {
                setPackageId(v);
                setVersionId('');
              }}
            >
              <SelectTrigger aria-label={m.wizard.fields.package} className="w-full">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(packages.data ?? [])
                  .filter((p) => p.status === 'ACTIVE')
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={m.wizard.fields.version} required error={versionError}>
            <Select value={versionId} onValueChange={setVersionId} disabled={!packageId}>
              <SelectTrigger aria-label={m.wizard.fields.version} className="w-full">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {(versions.data ?? []).map((v) => (
                  <SelectItem key={v.id} value={v.id} disabled={v.id === currentVersionId}>
                    {`${m.wizard.fields.version} ${v.version} · ${royaltyBrief(v)}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t.reason}>
            <Textarea
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={2000}
            />
          </FormField>
          <ErrorLine text={error} />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {m.common.close}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="assign-confirm">
              {t.assign}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
