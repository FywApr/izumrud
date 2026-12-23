import { zodResolver } from '@hookform/resolvers/zod';
import type { FranchiseRegistrationView } from '@izumrud/shared';
import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormProvider, useForm, type Resolver } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { SectionSelect } from '@/components/common/ResponsiveTabs';
import { Button } from '@/components/ui/button';
import { franchiseKeys, usePackages } from '@/components/franchise/franchise-queries';
import { RegistrationStatusBadge, InfoRow } from '@/components/franchise/FranchiseBits';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { toStepInput, toWizardValues } from '@/components/franchise/registration-mapping';
import {
  createStepSchema,
  STEP_OF_MISSING,
  WIZARD_STEPS,
  type WizardStep,
  type WizardValues,
} from '@/components/franchise/registration-schemas';
import {
  AddressStep,
  BankStep,
  BranchesStep,
  CompanyStep,
  ContactsStep,
  DocumentsStep,
  HeadStep,
  LicensesStep,
  PackageStep,
} from '@/components/franchise/RegistrationSteps';
import { ApproveDialog, RejectDialog } from '@/components/franchise/ReviewDialogs';
import { franchiseApi } from '@/shared/api/franchise-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { cn } from '@/lib/utils';

const isStep = (v: string | null): v is WizardStep =>
  v !== null && (WIZARD_STEPS as readonly string[]).includes(v);

/** Ошибки сервера с путями «company.city…» относятся к шагу «Адреса» в интерфейсе. */
function fieldPath(serverField: string): string {
  return serverField.replace(/^company\.(city|address|phone)$/, 'address.$1');
}

/**
 * Мастер регистрации франчайзи (ТЗ 2.5.9): 9 шагов, черновик, отправка, проверка и решение головного офиса.
 * Каждый шаг сохраняется отдельно (в API уходит только текущий раздел); отправка возможна, когда сервер
 * не сообщает о незаполненных шагах (missingSteps).
 */
export function RegistrationPage() {
  const { id } = useParams<{ id: string }>();
  const m = useMessages().fr;
  const t = m.wizard;
  const { can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const stepParam = params.get('step');
  const step: WizardStep = isStep(stepParam) ? stepParam : 'company';
  const [banner, setBanner] = useState<string | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);

  const reg = useQuery({
    queryKey: franchiseKeys.application(id ?? ''),
    queryFn: () => franchiseApi.getApplication(id!),
    enabled: Boolean(id),
  });
  const packages = usePackages(can(PERMISSIONS.FRANCHISE_READ));
  const registration = reg.data;

  const status = registration?.status ?? 'DRAFT';
  const canManage = can(PERMISSIONS.FRANCHISE_REGISTRATIONS_MANAGE);
  const editable = canManage && status === 'DRAFT';

  // Пакет приходит в заявке напрямую (`packageId`), без перебора версий всех пакетов.
  const derivedPackageId = registration?.packageId ?? '';

  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const messages = useMessages();
  const resolver: Resolver<WizardValues> = (values, ctx, options) =>
    (zodResolver(createStepSchema(stepRef.current, messages)) as unknown as Resolver<WizardValues>)(
      values,
      ctx,
      options,
    );
  const form = useForm<WizardValues>({
    resolver,
    defaultValues: toWizardValues(undefined, ''),
    shouldFocusError: true,
  });

  const loadedAt = registration ? `${registration.id}:${registration.updatedAt}` : '';
  useEffect(() => {
    if (registration) {
      form.reset(toWizardValues(registration, derivedPackageId), { keepDirtyValues: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedAt]);
  useEffect(() => {
    if (derivedPackageId && !form.getValues('package.packageId')) {
      form.setValue('package.packageId', derivedPackageId);
    }
  }, [derivedPackageId, form]);

  const setStep = (next: WizardStep) => {
    const p = new URLSearchParams(params);
    p.set('step', next);
    setParams(p, { replace: true });
    setBanner(null);
  };

  const applyView = (view: FranchiseRegistrationView) => {
    qc.setQueryData(franchiseKeys.application(view.id), view);
    void qc.invalidateQueries({ queryKey: franchiseKeys.applications });
  };

  const save = useMutation({
    mutationFn: (_vars: { target: WizardStep | null }) => {
      const input = toStepInput(step, form.getValues());
      return id ? franchiseApi.updateApplication(id, input) : franchiseApi.createApplication(input);
    },
    onSuccess: (view, { target }) => {
      toast.success(t.savedDraft);
      applyView(view);
      form.reset(toWizardValues(view, form.getValues('package.packageId')), {
        keepDirtyValues: true,
      });
      const nextStep = target ?? step;
      if (!id) {
        void navigate(`/franchise/applications/${view.id}?step=${nextStep}`, { replace: true });
      } else if (target) {
        setStep(target);
      }
    },
    onError: (e) => {
      const err = toApiError(e);
      for (const d of err.details ?? []) {
        form.setError(fieldPath(d.field) as never, { message: d.messages.join('; ') });
      }
      setBanner(actionErrorMessage(e, m.common.saveFailed));
    },
  });

  const onSave = (target: WizardStep | null) =>
    form.handleSubmit(() => {
      setBanner(null);
      save.mutate({ target });
    });

  const transition = useMutation({
    mutationFn: (kind: 'submit' | 'review') =>
      kind === 'submit' ? franchiseApi.submit(id!) : franchiseApi.startReview(id!),
    onSuccess: (view, kind) => {
      toast.success(kind === 'submit' ? t.submitted : t.reviewStarted);
      applyView(view);
      setBanner(null);
    },
    onError: (e) => setBanner(actionErrorMessage(e, m.common.saveFailed)),
  });

  const onDecision = (view: FranchiseRegistrationView, message: string) => {
    toast.success(message);
    applyView(view);
    void qc.invalidateQueries({ queryKey: franchiseKeys.organizations });
    setApproveOpen(false);
    setRejectOpen(false);
  };

  if (id && reg.isLoading) return <LoadingSkeleton variant="page" />;
  if (id && reg.error) {
    return (
      <ErrorState error={reg.error} title={m.common.loadError} onRetry={() => void reg.refetch()} />
    );
  }

  const missing = registration?.missingSteps ?? [];
  const missingWizardSteps = new Set<WizardStep>(missing.map((s) => STEP_OF_MISSING[s]));
  const dirty = form.formState.isDirty;
  const stepIndex = WIZARD_STEPS.indexOf(step);
  const visibleSteps = id ? WIZARD_STEPS : WIZARD_STEPS.slice(0, 1);
  const stepLabel = (s: WizardStep) => t.steps[s];
  const title = registration?.company.legalName || (id ? m.app.untitled : t.titleNew);
  const nextStep = WIZARD_STEPS[stepIndex + 1] ?? null;
  const submitBlockedText = !editable
    ? null
    : dirty
      ? t.unsavedBeforeSubmit
      : missing.length > 0
        ? t.submitBlocked(missing.map((s) => t.steps[STEP_OF_MISSING[s]]).join(', '))
        : null;

  const actions = (
    <>
      {editable && id ? (
        <Button
          type="button"
          onClick={() => transition.mutate('submit')}
          disabled={transition.isPending || dirty || missing.length > 0}
          data-testid="registration-submit"
        >
          {t.submit}
        </Button>
      ) : null}
      {id && status === 'SUBMITTED' && can(PERMISSIONS.FRANCHISE_REGISTRATIONS_REVIEW) ? (
        <Button
          type="button"
          onClick={() => transition.mutate('review')}
          disabled={transition.isPending}
          data-testid="registration-start-review"
        >
          {t.startReview}
        </Button>
      ) : null}
      {id && status === 'IN_REVIEW' && can(PERMISSIONS.FRANCHISE_APPROVE) ? (
        <Button
          type="button"
          onClick={() => setApproveOpen(true)}
          data-testid="registration-approve"
        >
          <Check aria-hidden />
          {t.approve}
        </Button>
      ) : null}
      {id &&
      (status === 'SUBMITTED' || status === 'IN_REVIEW') &&
      can(PERMISSIONS.FRANCHISE_APPROVE) ? (
        <Button
          type="button"
          variant="destructive"
          onClick={() => setRejectOpen(true)}
          data-testid="registration-reject"
        >
          {t.reject}
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="space-y-5">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/franchise?tab=applications">
            <ArrowLeft aria-hidden />
            {t.backToList}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={title}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {registration ? <RegistrationStatusBadge status={registration.status} /> : null}
            <span>{t.stepOf(stepIndex + 1, WIZARD_STEPS.length)}</span>
          </span>
        }
        actions={actions}
      />
      {submitBlockedText ? (
        <p className="text-sm text-muted-foreground" data-testid="submit-hint">
          {submitBlockedText}
        </p>
      ) : null}
      {registration && !editable ? (
        <section className="surface space-y-1 p-4" aria-label={t.decision}>
          <p className="text-sm text-muted-foreground">{t.readOnlyNote}</p>
          <dl className="divide-y">
            {registration.submittedAt ? (
              <InfoRow label={t.submittedAt}>{formatDateTime(registration.submittedAt)}</InfoRow>
            ) : null}
            {registration.reviewStartedAt ? (
              <InfoRow label={t.reviewStartedAt}>
                {formatDateTime(registration.reviewStartedAt)}
              </InfoRow>
            ) : null}
            {registration.decidedAt ? (
              <InfoRow label={t.decidedAt}>{formatDateTime(registration.decidedAt)}</InfoRow>
            ) : null}
            {registration.decisionComment ? (
              <InfoRow label={t.decisionComment}>{registration.decisionComment}</InfoRow>
            ) : null}
            {registration.organizationId ? (
              <InfoRow label={t.organizationCreated}>
                <Link
                  className="font-medium text-primary hover:underline"
                  to={`/franchise/${registration.organizationId}`}
                >
                  {registration.organizationName ?? t.openOrganization}
                </Link>
              </InfoRow>
            ) : null}
          </dl>
        </section>
      ) : null}
      {banner ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{banner}</span>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <SectionSelect
          className="lg:hidden"
          label={t.stepsLabel}
          value={step}
          onValueChange={(v) => setStep(v as WizardStep)}
          items={visibleSteps.map((s, i) => ({
            value: s,
            label: `${i + 1}. ${stepLabel(s)}${missingWizardSteps.has(s) ? ` — ${t.missingBadge.toLowerCase()}` : ''}`,
          }))}
        />
        <nav aria-label={t.stepsLabel} className="hidden lg:block">
          <ol className="surface space-y-0.5 p-2">
            {WIZARD_STEPS.map((s, i) => {
              const disabled = !id && s !== 'company';
              const active = s === step;
              return (
                <li key={s}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-current={active ? 'step' : undefined}
                    onClick={() => setStep(s)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
                      active ? 'bg-accent font-semibold text-accent-foreground' : 'hover:bg-muted',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs',
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border',
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">{stepLabel(s)}</span>
                    {missingWizardSteps.has(s) ? (
                      <>
                        <span aria-hidden className="size-2 rounded-full bg-amber-500" />
                        <span className="sr-only">{t.missingBadge}</span>
                      </>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <FormProvider {...form}>
          <form
            noValidate
            className="surface min-w-0 space-y-5 p-4 sm:p-6"
            onSubmit={(e) => void onSave(null)(e)}
            aria-labelledby="wizard-step-title"
          >
            <h2 id="wizard-step-title" className="text-base font-semibold">
              {stepIndex + 1}. {stepLabel(step)}
            </h2>
            <fieldset disabled={!editable} className="m-0 min-w-0 space-y-4 border-0 p-0">
              <legend className="sr-only">{stepLabel(step)}</legend>
              {step === 'company' ? <CompanyStep /> : null}
              {step === 'address' ? <AddressStep /> : null}
              {step === 'head' ? <HeadStep /> : null}
              {step === 'contacts' ? <ContactsStep readOnly={!editable} /> : null}
              {step === 'branches' ? <BranchesStep readOnly={!editable} /> : null}
              {step === 'bank' ? <BankStep /> : null}
              {step === 'licenses' ? <LicensesStep readOnly={!editable} /> : null}
              {step === 'package' ? (
                <PackageStep
                  packages={packages.data}
                  packagesLoading={packages.isLoading}
                  packagesError={packages.error}
                  onRetry={() => void packages.refetch()}
                />
              ) : null}
            </fieldset>
            {step === 'documents' ? (
              <DocumentsStep
                registrationId={id}
                status={registration?.status}
                canManage={canManage}
              />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={stepIndex === 0}
                onClick={() => setStep(WIZARD_STEPS[stepIndex - 1]!)}
              >
                {t.prev}
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {editable && step !== 'documents' ? (
                  <>
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={save.isPending}
                      data-testid="registration-save"
                    >
                      {t.saveDraft}
                    </Button>
                    {nextStep ? (
                      <Button
                        type="button"
                        disabled={save.isPending}
                        onClick={(e) => void onSave(nextStep)(e)}
                        data-testid="registration-next"
                      >
                        {t.next}
                      </Button>
                    ) : null}
                  </>
                ) : nextStep && id ? (
                  <Button type="button" onClick={() => setStep(nextStep)}>
                    {t.nextOnly}
                  </Button>
                ) : null}
              </div>
            </div>
          </form>
        </FormProvider>
      </div>

      {id ? (
        <>
          <ApproveDialog
            registrationId={id}
            open={approveOpen}
            onOpenChange={setApproveOpen}
            onDone={(v) => onDecision(v, t.approved)}
          />
          <RejectDialog
            registrationId={id}
            open={rejectOpen}
            onOpenChange={setRejectOpen}
            onDone={(v) => onDecision(v, t.rejected)}
          />
        </>
      ) : null}
    </div>
  );
}
