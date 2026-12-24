import { FileInput } from '@/components/common/FileInput';
import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CHILD_CREATE_STATUSES,
  CHILD_STATUS_LABELS,
  PARENT_RELATION_TYPES,
  PERMISSIONS,
  type ConflictCandidate,
} from '@izumrud/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, Loader2, MapPin, NotebookText, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { DuplicateDialog } from '@/components/children-parents/DuplicateDialog';
import { ParentPicker } from '@/components/children-parents/EntityPicker';
import { UnsavedChangesGuard } from '@/components/children-parents/UnsavedChangesGuard';
import { FormField } from '@/components/common/FormField';
import { MaskedPhoneInput } from '@/components/common/MaskedPhoneInput';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { SectionTitle } from '@/components/common/SectionTitle';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { accessBranchesApi, childrenApi, type CreateChildInput } from '@/shared/api/children-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { toApiRuPhone } from '@/shared/lib/phone-mask';
import { createChildSchema, type CreateChildForm } from './child-form-schema';

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <Card className="surface">
      <CardHeader>
        <SectionTitle icon={Icon}>{title}</SectionTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">{children}</CardContent>
    </Card>
  );
}

const DEFAULTS: CreateChildForm = {
  lastName: '',
  firstName: '',
  middleName: '',
  birthDate: '',
  iin: '',
  status: 'TRIAL',
  branchId: '',
  parentMode: 'existing',
  existingParent: null,
  parent: { lastName: '', firstName: '', middleName: '', phone: '', whatsappPhone: '', email: '' },
  relationshipType: 'MOTHER',
  isPrimaryContact: true,
  isLegalRepresentative: true,
  notes: '',
  comment: '',
};

/** Добавление ребёнка (ТЗ 2.1.1, 2.1.6): сценарии «существующий родитель» и «новый родитель». */
export function ChildCreatePage() {
  const m = useMessages();
  const c = m.cp.create;
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const schema = useMemo(() => createChildSchema(m), [m]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [duplicate, setDuplicate] = useState<{
    candidates: ConflictCandidate[];
    message: string;
    kind: 'child' | 'parent';
  } | null>(null);
  // К1: ИИН уже занят — создать вторую карточку нельзя, показываем ссылку на существующую.
  const [iinConflict, setIinConflict] = useState<{
    candidates: ConflictCandidate[];
    message: string;
  } | null>(null);
  const [confirmed, setConfirmed] = useState({ child: false, parent: false });
  const [saved, setSaved] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const branches = useQuery({
    queryKey: ['access-branches', 'children.create'],
    queryFn: () => accessBranchesApi.list('children.create'),
  });
  const canIin = can(PERMISSIONS.CHILDREN_IIN_READ);
  const canCreateParent = can(PERMISSIONS.PARENTS_CREATE);

  const form = useForm<CreateChildForm>({
    resolver: zodResolver(schema),
    // Без права создавать родителей доступен только выбор существующего.
    defaultValues: { ...DEFAULTS, parentMode: canCreateParent ? 'new' : 'existing' },
    mode: 'onChange',
  });
  const { register, handleSubmit, control, setValue, formState } = form;
  const { errors, isValid, isSubmitting, isDirty } = formState;
  const parentMode = useWatch({ control, name: 'parentMode' });

  // Единственный доступный филиал выбирается автоматически.
  const onlyBranchId = branches.data?.length === 1 ? branches.data[0]?.id : undefined;
  useEffect(() => {
    if (onlyBranchId) setValue('branchId', onlyBranchId, { shouldValidate: true });
  }, [onlyBranchId, setValue]);

  async function submit(values: CreateChildForm, overrides = confirmed) {
    setServerError(null);
    setIinConflict(null);
    const relation = {
      relationshipType: values.relationshipType,
      isPrimaryContact: values.isPrimaryContact,
      isLegalRepresentative: values.isLegalRepresentative,
    };
    const input: CreateChildInput = {
      lastName: values.lastName,
      firstName: values.firstName,
      middleName: values.middleName || undefined,
      birthDate: values.birthDate,
      iin: canIin && values.iin ? values.iin : undefined,
      status: values.status,
      branchId: values.branchId,
      notes: values.notes || undefined,
      comment: values.comment || undefined,
      confirmDuplicate: overrides.child || undefined,
      ...(values.parentMode === 'existing' && values.existingParent
        ? { existingParent: { parentId: values.existingParent.id, ...relation } }
        : {}),
      ...(values.parentMode === 'new'
        ? {
            newParent: {
              ...relation,
              confirmDuplicate: overrides.parent || undefined,
              parent: {
                lastName: values.parent.lastName,
                firstName: values.parent.firstName,
                middleName: values.parent.middleName || undefined,
                phone: toApiRuPhone(values.parent.phone),
                whatsappPhone: values.parent.whatsappPhone || undefined,
                email: values.parent.email || undefined,
              },
            },
          }
        : {}),
    };
    try {
      const child = await childrenApi.create(input);
      if (photo) {
        try {
          await childrenApi.uploadPhoto(child.id, photo);
        } catch {
          toast.warning(c.photoFailed);
        }
      }
      // Сразу применяем флаг, иначе защита от потери изменений заблокирует переход в карточку.
      flushSync(() => setSaved(true));
      await queryClient.invalidateQueries({ queryKey: ['children'] });
      toast.success(c.success);
      // К4: следующий шаг (пробное / абонемент) предлагается в карточке, без повторного выбора ребёнка.
      navigate(`/children/${child.id}?next=1`, { replace: true });
    } catch (error) {
      const apiError: ApiError = toApiError(error);
      if (apiError.code === 'POSSIBLE_DUPLICATE' && apiError.conflicts?.length) {
        const kind = apiError.conflicts[0]?.description?.startsWith('Родитель')
          ? 'parent'
          : 'child';
        setDuplicate({ candidates: apiError.conflicts, message: apiError.message, kind });
        return;
      }
      if (apiError.status === 409 && apiError.conflicts?.length) {
        setIinConflict({ candidates: apiError.conflicts, message: apiError.message });
        form.setError('iin', { message: apiError.message });
        return;
      }
      if (apiError.details?.length) {
        for (const issue of apiError.details) {
          mapServerIssue(issue.field, issue.messages.join('. '));
        }
      }
      setServerError(apiError.message);
    }
  }

  /** Поля ответа 400 сервера → поля формы (parent, phone и прямые совпадения). */
  function mapServerIssue(field: string, message: string) {
    if (field === 'phone' || field === 'newParent.parent.phone') {
      form.setError('parent.phone', { message });
    } else if (field === 'parent' || field === 'existingParent' || field === 'newParent') {
      if (form.getValues('parentMode') === 'existing') form.setError('existingParent', { message });
      else form.setError('parent.lastName', { message });
    } else if (field in DEFAULTS) {
      form.setError(field as keyof CreateChildForm, { message });
    }
  }

  const noBranches = branches.isSuccess && branches.data.length === 0;

  return (
    <form
      onSubmit={handleSubmit((values) => submit(values))}
      noValidate
      className="mx-auto max-w-5xl space-y-5 pb-24 [&_button]:scroll-mb-28 [&_input]:scroll-mb-28 [&_select]:scroll-mb-28 [&_textarea]:scroll-mb-28"
    >
      <UnsavedChangesGuard when={isDirty && !saved} />
      <PageHeader title={c.title} />

      {iinConflict ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          data-testid="iin-conflict"
        >
          <p className="font-medium">{c.iinConflictTitle}</p>
          <p>{c.iinConflictText}</p>
          <ul className="space-y-1">
            {iinConflict.candidates.map((candidate) => (
              <li key={candidate.id} className="flex flex-wrap items-center gap-2">
                <Link to={`/children/${candidate.id}`} className="font-medium underline">
                  {candidate.label}
                </Link>
                {candidate.description ? (
                  <span className="text-xs">{candidate.description}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : serverError ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {serverError}
        </p>
      ) : null}

      <Section title={c.childSection} icon={Baby}>
        <FormField label={c.lastName} error={errors.lastName} required>
          <Input autoComplete="off" {...register('lastName')} />
        </FormField>
        <FormField label={c.firstName} error={errors.firstName} required>
          <Input autoComplete="off" {...register('firstName')} />
        </FormField>
        <FormField label={c.middleName} error={errors.middleName}>
          <Input autoComplete="off" {...register('middleName')} />
        </FormField>
        <FormField label={c.birthDate} error={errors.birthDate} required>
          <ControlledDateField
            control={control}
            name="birthDate"
            max={todayInAlmaty()}
            min="1990-01-01"
          />
        </FormField>
        {canIin ? (
          <FormField label={c.iin} error={errors.iin} description={c.iinHint}>
            <Input inputMode="numeric" autoComplete="off" maxLength={12} {...register('iin')} />
          </FormField>
        ) : (
          <p className="self-end text-xs text-muted-foreground">{c.iinNoPermission}</p>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="child-photo">{c.photo}</Label>
          <FileInput
            id="child-photo"
            value={photo}
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
          />
          <p className="text-xs text-muted-foreground">{c.photoHint}</p>
        </div>
      </Section>

      <Section title={c.placementSection} icon={MapPin}>
        <FormField
          label={c.branch}
          error={errors.branchId}
          required
          description={noBranches ? c.noBranches : undefined}
        >
          <Controller
            control={control}
            name="branchId"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={noBranches}>
                <SelectTrigger className="w-full" aria-label={c.branch}>
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {branches.data?.map((branch) => (
                    <SelectItem key={branch.id} value={branch.id}>
                      {branch.name} · {branch.organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField label={c.status} error={errors.status} required description={c.statusHint}>
          <Controller
            control={control}
            name="status"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger className="w-full" aria-label={c.status}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHILD_CREATE_STATUSES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {CHILD_STATUS_LABELS[status]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
      </Section>

      <Card className="surface">
        <CardHeader>
          <SectionTitle icon={Users}>{c.parentSection}</SectionTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Controller
            control={control}
            name="parentMode"
            render={({ field }) => (
              <RadioGroup
                value={field.value}
                onValueChange={field.onChange}
                className="flex flex-col gap-2 sm:flex-row sm:gap-6"
                aria-label={c.parentMode}
              >
                {(
                  [
                    ['existing', c.parentExisting],
                    ...(canCreateParent ? [['new', c.parentNew]] : []),
                  ] as [string, string][]
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2 text-sm">
                    <RadioGroupItem value={value} />
                    {label}
                  </label>
                ))}
              </RadioGroup>
            )}
          />
          <p className="text-xs text-muted-foreground">{c.parentMust}</p>

          {parentMode === 'existing' ? (
            <div className="space-y-1">
              <Controller
                control={control}
                name="existingParent"
                render={({ field }) => (
                  <ParentPicker value={field.value} onChange={field.onChange} />
                )}
              />
              {errors.existingParent ? (
                <p className="text-xs text-destructive">{errors.existingParent.message}</p>
              ) : null}
            </div>
          ) : null}

          {parentMode === 'new' ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label={m.cp.parents.fields.lastName}
                error={errors.parent?.lastName}
                required
              >
                <Input autoComplete="off" {...register('parent.lastName')} />
              </FormField>
              <FormField
                label={m.cp.parents.fields.firstName}
                error={errors.parent?.firstName}
                required
              >
                <Input autoComplete="off" {...register('parent.firstName')} />
              </FormField>
              <FormField label={m.cp.parents.fields.middleName} error={errors.parent?.middleName}>
                <Input autoComplete="off" {...register('parent.middleName')} />
              </FormField>
              <FormField
                label={m.cp.parents.fields.phone}
                error={errors.parent?.phone}
                required
                description={c.phoneHint}
              >
                <MaskedPhoneInput control={control} name="parent.phone" />
              </FormField>
              <FormField label={m.cp.parents.fields.whatsapp} error={errors.parent?.whatsappPhone}>
                <Input type="tel" inputMode="tel" {...register('parent.whatsappPhone')} />
              </FormField>
              <FormField label={m.cp.parents.fields.email} error={errors.parent?.email}>
                <Input type="email" {...register('parent.email')} />
              </FormField>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label={c.relationType} required>
              <Controller
                control={control}
                name="relationshipType"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full" aria-label={c.relationType}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PARENT_RELATION_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {m.cp.relation[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <Controller
              control={control}
              name="isPrimaryContact"
              render={({ field }) => (
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                  {c.primaryContact}
                </label>
              )}
            />
            <Controller
              control={control}
              name="isLegalRepresentative"
              render={({ field }) => (
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                  />
                  {c.legalRepresentative}
                </label>
              )}
            />
          </div>
        </CardContent>
      </Card>

      <Card className="surface">
        <CardHeader>
          <SectionTitle icon={NotebookText}>{c.extraSection}</SectionTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <FormField label={c.notes} error={errors.notes}>
            <Textarea rows={3} {...register('notes')} />
          </FormField>
          <FormField label={c.comment} error={errors.comment}>
            <Textarea rows={3} {...register('comment')} />
          </FormField>
        </CardContent>
      </Card>

      <div className="surface sticky bottom-2 z-10 flex justify-end gap-2 px-4 py-3">
        <Button asChild variant="outline">
          <Link to="/children">{c.cancel}</Link>
        </Button>
        <Button
          type="submit"
          disabled={!isValid || isSubmitting || noBranches}
          data-testid="child-submit"
        >
          {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {isSubmitting ? c.saving : c.submit}
        </Button>
      </div>

      <DuplicateDialog
        open={duplicate !== null}
        candidates={duplicate?.candidates ?? []}
        message={duplicate?.message}
        hrefFor={(candidate) =>
          duplicate?.kind === 'parent' ? `/parents/${candidate.id}` : `/children/${candidate.id}`
        }
        pending={isSubmitting}
        onCancel={() => setDuplicate(null)}
        onConfirm={() => {
          const next = { ...confirmed, [duplicate?.kind ?? 'child']: true };
          setConfirmed(next);
          setDuplicate(null);
          void handleSubmit((values) => submit(values, next))();
        }}
      />
    </form>
  );
}
