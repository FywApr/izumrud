import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type CrmCheckResult, type CrmConnectionView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, KeyRound, PlugZap, TriangleAlert, Webhook } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { CrmStatusIndicator } from '@/components/crm/CrmStatusIndicator';
import { CONNECTION_TONE, crmErrorMessage } from '@/components/crm/crm-ui';
import { Button } from '@/components/ui/button';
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
import type { ApiError } from '@/shared/api/errors';
import { crmQueryKeys, integrationsApi } from '@/shared/api/integrations-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { buildCrmUpdate, crmFormSchema, initialCrmForm, type CrmFormValues } from './crm-logic';
import { WebhookSecretDialog } from './WebhookSecretDialog';

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Info;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-label={title}>
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-4.5 text-primary" aria-hidden />
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Подключение AmoCRM (ТЗ 2.4.4–2.4.5): провайдер, статус, доступы, проверка, webhook. */
export function CrmSettingsPage() {
  const m = useMessages().crm;
  const scope = useOrgScope(PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE);
  const connection = useQuery<CrmConnectionView, ApiError>({
    queryKey: crmQueryKeys.connection(scope.organizationId),
    queryFn: () => integrationsApi.getConnection(scope.organizationId),
    enabled: Boolean(scope.organizationId),
  });

  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {scope.branches.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {scope.branches.isError ? <ErrorState onRetry={() => void scope.branches.refetch()} /> : null}
      {scope.branches.data && scope.organizations.length === 0 ? (
        <EmptyState title={m.noOrganizations} />
      ) : null}
      {scope.organizations.length > 1 ? (
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="crm-org">{m.organization}</Label>
          <Select value={scope.organizationId} onValueChange={scope.setOrganizationId}>
            <SelectTrigger id="crm-org" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scope.organizations.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {connection.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {connection.isError ? (
        <ErrorState
          title={m.loadError}
          description={connection.error.status === 403 ? m.errors.forbidden : undefined}
          requestId={connection.error.requestId}
          onRetry={() => void connection.refetch()}
        />
      ) : null}
      {connection.data ? (
        <ConnectionPanels key={scope.organizationId} view={connection.data} />
      ) : null}
    </div>
  );
}

function ConnectionPanels({ view }: { view: CrmConnectionView }) {
  const messages = useMessages();
  const m = messages.crm;
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: crmQueryKeys.all });

  const schema = useMemo(() => crmFormSchema(m.form), [m.form]);
  const form = useForm<CrmFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initialCrmForm(view),
  });

  // Смена адреса без нового токена: сервер сбрасывает токен (hasCredentials:false / NOT_CONNECTED).
  const [tokenReset, setTokenReset] = useState(false);
  const save = useMutation<CrmConnectionView, ApiError, CrmFormValues>({
    mutationFn: (values) => {
      const body = buildCrmUpdate(view, values);
      if (!body) return Promise.resolve(view);
      return integrationsApi.updateConnection(body);
    },
    onSuccess: (result, values) => {
      const body = buildCrmUpdate(view, values);
      if (!body) {
        toast.info(m.form.nothingToSave);
        return;
      }
      const reset = Boolean(body.baseUrl) && !body.accessToken && !result.hasCredentials;
      setTokenReset(reset);
      if (reset) toast.warning(m.form.tokenResetNotice);
      // Токен сразу убираем из формы — он больше нигде не хранится.
      form.setValue('accessToken', '');
      toast.success(m.form.saved);
      void invalidate();
    },
  });

  const clear = useMutation<CrmConnectionView, ApiError>({
    mutationFn: () =>
      integrationsApi.updateConnection({
        organizationId: view.organizationId,
        clearCredentials: true,
      }),
    onSuccess: () => void invalidate(),
  });

  const check = useMutation<CrmCheckResult, ApiError>({
    mutationFn: () => integrationsApi.check(view.organizationId),
    onSuccess: () => void invalidate(),
  });

  // Секрет — только в локальном состоянии окна; мутация не хранит результат (gcTime: 0 + reset).
  const [secret, setSecret] = useState<{ secret: string; webhookPath: string } | null>(null);
  const rotate = useMutation<{ secret: string; webhookPath: string }, ApiError>({
    mutationFn: () => integrationsApi.rotateWebhookSecret(view.organizationId),
    gcTime: 0,
    onSuccess: (data) => {
      setSecret(data);
      rotate.reset();
      void invalidate();
    },
  });

  const webhookUrl = (path: string) => `${window.location.origin}${path}`;
  const errors = form.formState.errors;
  const [watchedBaseUrl, watchedToken, watchedEnabled] = useWatch({
    control: form.control,
    name: ['baseUrl', 'accessToken', 'enabled'],
  });
  const baseUrlChanging =
    view.hasCredentials &&
    watchedBaseUrl.trim() !== '' &&
    watchedBaseUrl.trim() !== (view.baseUrl ?? '') &&
    watchedToken === '';
  const enabledButNotConnected =
    watchedEnabled && (!view.hasCredentials || view.status === 'NOT_CONNECTED');

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={PlugZap} title={m.provider.title}>
          <RadioGroup value="AMOCRM" aria-label={m.provider.title}>
            <label className="flex items-center gap-3 rounded-lg border p-3 text-sm">
              <RadioGroupItem value="AMOCRM" aria-label={m.provider.amocrm} />
              <span className="font-medium">{m.provider.amocrm}</span>
              <span className="ml-auto text-xs text-muted-foreground">{m.provider.selected}</span>
            </label>
            <label className="flex items-center gap-3 rounded-lg border border-dashed p-3 text-sm opacity-70">
              <RadioGroupItem
                value="BITRIX24"
                disabled
                aria-label={`${m.provider.bitrix}: ${m.provider.bitrixHint}`}
              />
              <span className="font-medium">{m.provider.bitrix}</span>
              <span className="ml-auto text-xs text-muted-foreground">{m.provider.bitrixHint}</span>
            </label>
          </RadioGroup>
          <p className="flex gap-2 rounded-lg bg-sky-50 p-3 text-xs text-sky-900">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{m.adapterNote}</span>
          </p>
        </Section>

        <Section icon={Info} title={m.status.title}>
          <div className="space-y-2 text-sm" data-testid="crm-connection-status">
            <StatusBadge label={view.statusLabel} tone={CONNECTION_TONE[view.status]} />
            <CrmStatusIndicator organizationId={view.organizationId} showDetails hideBadge />
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">{m.status.lastChecked}</dt>
              <dd>{view.lastCheckedAt ? formatDateTime(view.lastCheckedAt) : m.status.never}</dd>
              {view.lastError ? (
                <>
                  <dt className="text-muted-foreground">{m.status.lastError}</dt>
                  <dd className="break-words text-destructive">
                    {formatDateTime(view.lastErrorAt)} · {view.lastError}
                  </dd>
                </>
              ) : null}
            </dl>
          </div>
          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? m.check.running : m.check.action}
            </Button>
            {check.data ? (
              <div role="status" className="space-y-1 text-sm" data-testid="crm-check-result">
                <p className="font-medium">{m.check.result}</p>
                <StatusBadge
                  label={check.data.ok ? m.check.ok : check.data.statusLabel}
                  tone={check.data.ok ? 'success' : CONNECTION_TONE[check.data.status]}
                />
                {check.data.error && check.data.error !== check.data.statusLabel ? (
                  <p className="text-xs break-words text-destructive">{check.data.error}</p>
                ) : null}
              </div>
            ) : null}
            {check.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {crmErrorMessage(check.error, messages)}
              </p>
            ) : null}
          </div>
        </Section>
      </div>

      <Section icon={KeyRound} title={m.form.title}>
        {!view.secretStorageAvailable ? (
          <p
            role="alert"
            className="flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="crm-no-key"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{m.noKey}</span>
          </p>
        ) : null}
        {tokenReset && !view.hasCredentials ? (
          <div
            role="alert"
            className="flex gap-2 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="crm-token-reset"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              <p className="font-medium">{m.form.tokenResetNotice}</p>
              <p className="text-xs">{m.form.tokenResetHint}</p>
            </div>
          </div>
        ) : null}
        <form
          noValidate
          className="grid gap-4 md:grid-cols-2"
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
        >
          <FormField
            label={m.form.baseUrl}
            description={
              baseUrlChanging ? (
                <>
                  {m.form.baseUrlHint}
                  <span className="mt-1 block text-amber-800" data-testid="crm-baseurl-change-hint">
                    {m.form.baseUrlChangeHint}
                  </span>
                </>
              ) : (
                m.form.baseUrlHint
              )
            }
            error={errors.baseUrl}
          >
            <Input
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder={m.form.baseUrlPlaceholder}
              {...form.register('baseUrl')}
            />
          </FormField>
          <div className="space-y-1.5">
            <FormField
              label={m.form.token}
              description={m.form.tokenHint}
              error={errors.accessToken}
            >
              <Input
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                {...form.register('accessToken')}
              />
            </FormField>
            <div className="flex flex-wrap items-center gap-2" data-testid="crm-token-flag">
              <StatusBadge
                label={view.hasCredentials ? m.form.tokenSaved : m.form.tokenNotSaved}
                tone={view.hasCredentials ? 'success' : 'neutral'}
              />
              {view.hasCredentials ? (
                <ConfirmDialog
                  trigger={
                    <Button type="button" variant="link" size="sm" disabled={clear.isPending}>
                      {m.form.clearCredentials}
                    </Button>
                  }
                  title={m.form.clearConfirmTitle}
                  description={m.form.clearConfirmText}
                  destructive
                  onConfirm={() => clear.mutateAsync().catch(() => undefined)}
                />
              ) : null}
            </div>
            {clear.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {crmErrorMessage(clear.error, messages)}
              </p>
            ) : null}
          </div>
          <div className="space-y-1 md:col-span-2">
            <Controller
              control={form.control}
              name="enabled"
              render={({ field }) => (
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(c) => field.onChange(c === true)}
                  />
                  {m.form.enabled}
                </label>
              )}
            />
            <p className="text-xs text-muted-foreground">{m.form.enabledHint}</p>
            {enabledButNotConnected ? (
              <p
                className="flex gap-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900"
                data-testid="crm-enabled-not-connected"
              >
                <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>{m.form.enabledNotConnected}</span>
              </p>
            ) : null}
          </div>
          {save.isError ? (
            <p
              role="alert"
              className="text-sm text-destructive md:col-span-2"
              data-testid="crm-save-error"
            >
              {crmErrorMessage(save.error, messages)}
            </p>
          ) : null}
          <div className="md:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              {m.form.save}
            </Button>
          </div>
        </form>
      </Section>

      <Section icon={Webhook} title={m.webhook.title}>
        <div className="space-y-1">
          <p className="text-sm font-medium">{m.webhook.url}</p>
          {view.webhookPath ? (
            <p className="font-mono text-xs break-all" data-testid="crm-webhook-url">
              {webhookUrl(view.webhookPath)}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{m.webhook.urlMissing}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge
            label={view.hasWebhookSecret ? m.webhook.secretSet : m.webhook.secretNotSet}
            tone={view.hasWebhookSecret ? 'success' : 'neutral'}
          />
          {view.hasWebhookSecret ? (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="outline" disabled={rotate.isPending}>
                  {m.webhook.reissue}
                </Button>
              }
              title={m.webhook.reissueConfirmTitle}
              description={m.webhook.reissueConfirmText}
              onConfirm={() => rotate.mutateAsync().catch(() => undefined)}
            />
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={rotate.isPending}
              onClick={() => rotate.mutate()}
            >
              {m.webhook.issue}
            </Button>
          )}
        </div>
        {rotate.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {crmErrorMessage(rotate.error, messages)}
          </p>
        ) : null}
      </Section>

      {secret ? (
        <WebhookSecretDialog
          secret={secret.secret}
          webhookUrl={webhookUrl(secret.webhookPath)}
          onClose={() => setSecret(null)}
        />
      ) : null}
    </>
  );
}
