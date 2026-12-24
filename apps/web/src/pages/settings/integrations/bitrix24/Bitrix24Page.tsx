import { zodResolver } from '@hookform/resolvers/zod';
import {
  BITRIX24_CHILD_STATUSES,
  BITRIX24_MAPPING_KEYS,
  PERMISSIONS,
  type Bitrix24ConnectionStatus,
  type Bitrix24ConnectionView,
  type Bitrix24EventType,
  type CrmCheckResult,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Controller, useFieldArray, useForm, type UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ScrollableTabs } from '@/components/common/ScrollableTabs';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { bitrix24Api, bitrix24QueryKeys } from '@/shared/api/bitrix24-api';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import {
  bitrix24FormSchema,
  buildBitrix24Settings,
  buildBitrix24Update,
  EVENT_GROUPS,
  initialBitrix24Form,
  type Bitrix24FormValues,
} from './bitrix24-logic';
import {
  DryRunPanel,
  InboundEventsPanel,
  JournalPanel,
  PanelSection,
  PrimaryProviderPanel,
} from './Bitrix24Panels';

const STATUS_TONE: Record<Bitrix24ConnectionStatus, StatusTone> = {
  NOT_CONNECTED: 'warning',
  CONFIGURED: 'info',
  CONNECTED: 'success',
  ERROR: 'danger',
  DISABLED: 'neutral',
};

const NO_BRANCH = '__none__';

const SECTION_KEYS = ['connection', 'mapping', 'check', 'events'] as const;
type SectionKey = (typeof SECTION_KEYS)[number];
/** Якоря разделов (id секций) → вкладка, в которой они находятся. */
const SECTION_OF_ANCHOR: Record<string, SectionKey> = {
  'bx-connection-section': 'connection',
  'bx-events-types-section': 'connection',
  'bx-webhook-section': 'connection',
  'bx-mapping-section': 'mapping',
  'bx-branch-section': 'mapping',
  'bx-child-status-section': 'mapping',
  'bx-primary-section': 'check',
  'bx-dry-section': 'check',
  'bx-events-section': 'events',
  'bx-journal-section': 'events',
};

interface BranchOption {
  id: string;
  name: string;
}

/** Администрирование Битрикс24 (доработки 17.12.2026, Б1/Б2): подключение, маппинг, проверка, события. */
export function Bitrix24Page() {
  const m = useMessages().bx;
  const { can } = useAuth();
  const scope = useOrgScope(PERMISSIONS.INTEGRATIONS_CRM_CONFIGURE);
  const connection = useQuery<Bitrix24ConnectionView, ApiError>({
    queryKey: bitrix24QueryKeys.connection(scope.organizationId),
    queryFn: () => bitrix24Api.getConnection(scope.organizationId),
    enabled: Boolean(scope.organizationId),
  });
  const branches: BranchOption[] = useMemo(
    () =>
      (scope.branches.data ?? [])
        .filter((b) => b.organization.id === scope.organizationId)
        .map((b) => ({ id: b.id, name: b.name })),
    [scope.branches.data, scope.organizationId],
  );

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
          <Label htmlFor="bx-org">{m.organization}</Label>
          <Select value={scope.organizationId} onValueChange={scope.setOrganizationId}>
            <SelectTrigger id="bx-org" className="w-full">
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
          error={connection.error}
          onRetry={() => void connection.refetch()}
        />
      ) : null}
      {connection.data ? (
        <Panels
          key={scope.organizationId}
          view={connection.data}
          branches={branches}
          canLog={can(PERMISSIONS.INTEGRATIONS_CRM_LOG_READ)}
        />
      ) : null}
    </div>
  );
}

function Panels({
  view,
  branches,
  canLog,
}: {
  view: Bitrix24ConnectionView;
  branches: BranchOption[];
  canLog: boolean;
}) {
  const m = useMessages().bx;
  const queryClient = useQueryClient();
  const schema = useMemo(
    () =>
      bitrix24FormSchema({
        restWebhookInvalid: m.connection.restWebhookInvalid,
        applicationTokenInvalid: m.connection.applicationTokenInvalid,
        codeInvalid: m.mapping.codeInvalid,
        valueRequired: m.branch.valueRequired,
        valueDuplicate: m.branch.valueDuplicate,
        targetRequired: m.branch.targetRequired,
        fieldRequired: m.branch.fieldRequired,
      }),
    [m],
  );
  const form = useForm<Bitrix24FormValues>({
    resolver: zodResolver(schema),
    defaultValues: initialBitrix24Form(view),
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [journalEvent, setJournalEvent] = useState('');
  const journalRef = useRef<HTMLDivElement>(null);

  const save = useMutation<Bitrix24ConnectionView, ApiError, Bitrix24FormValues>({
    mutationFn: (values) => {
      const body = buildBitrix24Update(view, values);
      if (!body) return Promise.resolve(view);
      return bitrix24Api.updateConnection(body);
    },
    onMutate: () => setSaveError(null),
    onSuccess: (result, values) => {
      if (!buildBitrix24Update(view, values)) {
        toast.info(m.save.nothing);
        return;
      }
      // Секреты сразу убираются из формы: они нигде больше не хранятся и не показываются.
      form.reset(initialBitrix24Form(result));
      queryClient.setQueryData(bitrix24QueryKeys.connection(view.organizationId), result);
      void queryClient.invalidateQueries({ queryKey: bitrix24QueryKeys.all });
      toast.success(m.save.saved);
    },
    onError: (e) => setSaveError(e.message || m.save.failed),
  });

  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const hashSection = SECTION_OF_ANCHOR[window.location.hash.replace('#', '')];
  const sections = SECTION_KEYS.filter((k) => k !== 'events' || canLog);
  const initial = (requested ?? hashSection ?? 'connection') as SectionKey;
  const section: SectionKey = sections.includes(initial) ? initial : 'connection';
  const setSection = (v: string) => {
    const next = new URLSearchParams(params);
    if (v === 'connection') next.delete('section');
    else next.set('section', v);
    setParams(next, { replace: true });
  };
  // Якорь вида #bx-mapping-section открывает нужную вкладку и прокручивает к разделу.
  useEffect(() => {
    const id = window.location.hash.replace('#', '');
    if (id && SECTION_OF_ANCHOR[id] === section) {
      document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
    }
  }, [section]);
  const editing = section === 'connection' || section === 'mapping';

  return (
    <div className="space-y-5">
      <StatusCard view={view} />
      <Tabs value={section} onValueChange={setSection} className="gap-4">
        <ScrollableTabs activeKey={section}>
          <TabsList variant="line" aria-label={m.sections.label} className="w-max">
            {sections.map((k) => (
              <TabsTrigger key={k} value={k} data-testid={`bx-tab-${k}`}>
                {m.sections[k]}
              </TabsTrigger>
            ))}
          </TabsList>
        </ScrollableTabs>
        <form
          noValidate
          className="space-y-5"
          onSubmit={(e) => void form.handleSubmit((v) => save.mutate(v))(e)}
          aria-label={m.title}
        >
          <TabsContent value="connection" forceMount className="space-y-5">
            <ConnectionSection view={view} form={form} />
            <EventTypesSection form={form} />
          </TabsContent>
          <TabsContent value="mapping" forceMount className="space-y-5">
            <MappingSection form={form} />
            <BranchSection form={form} branches={branches} />
            <ChildStatusSection form={form} />
          </TabsContent>
          <div hidden={!editing} className="space-y-3">
            {saveError ? (
              <p role="alert" className="text-sm font-medium text-destructive">
                {saveError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? m.save.saving : m.save.action}
              </Button>
            </div>
          </div>
        </form>
        <TabsContent value="connection" forceMount>
          <WebhookSection view={view} />
        </TabsContent>
        <TabsContent value="check" forceMount className="space-y-5">
          <PrimaryProviderPanel organizationId={view.organizationId} />
          <DryRunPanel
            organizationId={view.organizationId}
            getSettings={async () => {
              const valid = await form.trigger();
              return valid ? buildBitrix24Settings(form.getValues()) : null;
            }}
          />
        </TabsContent>
        {canLog ? (
          <TabsContent value="events" forceMount className="space-y-5">
            <InboundEventsPanel
              organizationId={view.organizationId}
              onShowJournal={(id) => {
                setJournalEvent(id);
                journalRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
              }}
            />
            <div ref={journalRef}>
              <JournalPanel
                organizationId={view.organizationId}
                inboundEventId={journalEvent}
                onClearEvent={() => setJournalEvent('')}
              />
            </div>
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}

function StatusCard({ view }: { view: Bitrix24ConnectionView }) {
  const m = useMessages().bx.status;
  const queryClient = useQueryClient();
  const [result, setResult] = useState<CrmCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const check = useMutation<CrmCheckResult, ApiError>({
    mutationFn: () => bitrix24Api.check(view.organizationId),
    onMutate: () => {
      setResult(null);
      setCheckError(null);
    },
    onSuccess: (r) => {
      setResult(r);
      void queryClient.invalidateQueries({ queryKey: bitrix24QueryKeys.all });
    },
    onError: (e) => setCheckError(e.message || m.checkFailed),
  });
  const hint: Record<Bitrix24ConnectionStatus, string> = {
    NOT_CONNECTED: m.notConnectedHint,
    CONFIGURED: m.configuredHint,
    CONNECTED: m.connectedHint,
    ERROR: m.errorHint,
    DISABLED: m.disabledHint,
  };
  return (
    <section
      className="surface space-y-3 p-4 sm:p-5"
      aria-labelledby="bx-status"
      data-testid="bx-status"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="bx-status" className="text-base font-semibold">
          {m.title}
        </h2>
        <StatusBadge label={view.statusLabel} tone={STATUS_TONE[view.status]} />
      </div>
      <p className="text-sm text-muted-foreground">{hint[view.status]}</p>
      {!view.secretStorageAvailable ? (
        <p role="alert" className="flex gap-2 text-sm text-amber-800">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {m.storageUnavailable}
        </p>
      ) : null}
      {view.missing.length > 0 ? (
        <div>
          <p className="text-sm font-medium">{m.missingTitle}</p>
          <ul className="list-inside list-disc text-sm" data-testid="bx-missing">
            {view.missing.map((key) => (
              <li key={key}>{m.missing[key] ?? key}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.settingsIssues.length > 0 ? (
        <div>
          <p className="text-sm font-medium">{m.issuesTitle}</p>
          <ul className="list-inside list-disc text-sm">
            {view.settingsIssues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-cols-4">
        {view.portalUrl ? (
          <Info label={m.portal}>
            <span className="break-all">{view.portalUrl}</span>
          </Info>
        ) : null}
        <Info label={m.lastChecked}>{formatDateTime(view.lastCheckedAt)}</Info>
        <Info label={m.lastSuccess}>{formatDateTime(view.lastSuccessAt)}</Info>
        <Info label={m.counters}>
          {m.queued}: {view.counters.queued} · {m.failed}: {view.counters.failed} · {m.processed}:{' '}
          {view.counters.processed}
        </Info>
      </dl>
      {view.lastError ? (
        <p className="text-sm break-words text-destructive">
          <span className="font-medium">{m.lastError}:</span> {view.lastError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={check.isPending}
          onClick={() => check.mutate()}
        >
          {check.isPending ? m.checking : m.check}
        </Button>
        {result ? (
          <p role="status" className="text-sm">
            <span className="font-medium">{result.ok ? m.checkOk : m.checkFail}</span>
            {' — '}
            {result.statusLabel}
            {result.error ? `: ${result.error}` : ''}
          </p>
        ) : null}
        {checkError ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {checkError}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

function ConnectionSection({
  view,
  form,
}: {
  view: Bitrix24ConnectionView;
  form: UseFormReturn<Bitrix24FormValues>;
}) {
  const m = useMessages().bx.connection;
  const queryClient = useQueryClient();
  const clear = useMutation<
    Bitrix24ConnectionView,
    ApiError,
    { clearRestWebhookUrl: true } | { clearApplicationToken: true }
  >({
    mutationFn: (flag) =>
      bitrix24Api.updateConnection({ organizationId: view.organizationId, ...flag }),
    onSuccess: (result) => {
      queryClient.setQueryData(bitrix24QueryKeys.connection(view.organizationId), result);
      toast.success(m.cleared);
    },
    onError: (e) => toast.error(e.message),
  });
  const errors = form.formState.errors;
  return (
    <PanelSection id="bx-connection" title={m.title}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{m.restWebhookUrl}:</span>
          <StatusBadge
            label={view.hasRestWebhookUrl ? m.isSet : m.isNotSet}
            tone={view.hasRestWebhookUrl ? 'success' : 'neutral'}
          />
          {view.hasRestWebhookUrl ? (
            <ConfirmDialog
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={clear.isPending}
                  aria-label={`${m.clear}: ${m.restWebhookUrl}`}
                >
                  <Trash2 aria-hidden />
                  {m.clear}
                </Button>
              }
              title={m.clearRestTitle}
              description={m.clearText}
              destructive
              confirmLabel={m.clear}
              onConfirm={() => clear.mutateAsync({ clearRestWebhookUrl: true }).catch(() => null)}
            />
          ) : null}
        </div>
        <FormField
          label={m.restWebhookUrl}
          description={`${m.restWebhookHint} ${view.hasRestWebhookUrl ? `${m.replacePlaceholder}. ${m.emptyKeeps}` : ''}`.trim()}
          error={errors.restWebhookUrl}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={!view.secretStorageAvailable}
            {...form.register('restWebhookUrl')}
          />
        </FormField>
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{m.applicationToken}:</span>
          <StatusBadge
            label={view.hasApplicationToken ? m.isSet : m.isNotSet}
            tone={view.hasApplicationToken ? 'success' : 'neutral'}
          />
          {view.hasApplicationToken ? (
            <ConfirmDialog
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={clear.isPending}
                  aria-label={`${m.clear}: ${m.applicationToken}`}
                >
                  <Trash2 aria-hidden />
                  {m.clear}
                </Button>
              }
              title={m.clearTokenTitle}
              description={m.clearText}
              destructive
              confirmLabel={m.clear}
              onConfirm={() => clear.mutateAsync({ clearApplicationToken: true }).catch(() => null)}
            />
          ) : null}
        </div>
        <FormField
          label={m.applicationToken}
          description={`${m.applicationTokenHint} ${view.hasApplicationToken ? `${m.replacePlaceholder}. ${m.emptyKeeps}` : ''}`.trim()}
          error={errors.applicationToken}
        >
          <Input
            type="password"
            autoComplete="off"
            spellCheck={false}
            {...form.register('applicationToken')}
          />
        </FormField>
      </div>
      <Controller
        control={form.control}
        name="enabled"
        render={({ field }) => (
          <div className="flex items-start gap-2">
            <Checkbox
              id="bx-enabled"
              checked={field.value}
              onCheckedChange={(v) => field.onChange(v === true)}
              aria-describedby="bx-enabled-hint"
            />
            <div className={view.status === 'NOT_CONNECTED' ? 'opacity-80' : undefined}>
              <Label htmlFor="bx-enabled">
                {view.status === 'NOT_CONNECTED' ? m.enabledPending : m.enabled}
                {view.status === 'NOT_CONNECTED' ? (
                  <StatusBadge label={m.enabledPendingBadge} tone="warning" />
                ) : null}
              </Label>
              <p id="bx-enabled-hint" className="text-xs text-muted-foreground">
                {view.status === 'NOT_CONNECTED' ? m.enabledPendingHint : m.enabledHint}
              </p>
            </div>
          </div>
        )}
      />
    </PanelSection>
  );
}

function WebhookSection({ view }: { view: Bitrix24ConnectionView }) {
  const m = useMessages().bx.webhook;
  const [issued, setIssued] = useState<{ secret: string; webhookPath: string } | null>(null);
  const queryClient = useQueryClient();
  const rotate = useMutation<{ secret: string; webhookPath: string }, ApiError>({
    mutationFn: () => bitrix24Api.rotateWebhookSecret(view.organizationId),
    onSuccess: (r) => {
      setIssued(r);
      void queryClient.invalidateQueries({ queryKey: bitrix24QueryKeys.all });
    },
    onError: (e) => toast.error(e.message || m.failed),
  });
  return (
    <PanelSection id="bx-webhook" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.text}</p>
      <p className="text-sm">
        <span className="font-medium">{m.path}:</span>{' '}
        <code className="break-all">{view.webhookPath ?? m.notIssued}</code>
      </p>
      {view.hasApplicationToken ? (
        <ConfirmDialog
          trigger={
            <Button type="button" variant="outline" disabled={rotate.isPending}>
              {m.reissue}
            </Button>
          }
          title={m.confirmTitle}
          description={m.confirmText}
          onConfirm={() => rotate.mutateAsync().catch(() => null)}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={rotate.isPending}
          onClick={() => rotate.mutate()}
        >
          {m.issue}
        </Button>
      )}
      {issued ? <SecretDialog issued={issued} onClose={() => setIssued(null)} /> : null}
    </PanelSection>
  );
}

/** Одноразовый показ секрета: живёт только в состоянии этого окна, в кэш запросов не попадает. */
function SecretDialog({
  issued,
  onClose,
}: {
  issued: { secret: string; webhookPath: string };
  onClose: () => void;
}) {
  const m = useMessages().bx.webhook;
  const url = `${window.location.origin}${issued.webhookPath}?token=${issued.secret}`;
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(m.copied);
    } catch {
      toast.error(m.copyFailed);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()} data-testid="bx-secret-dialog">
        <DialogHeader>
          <DialogTitle>{m.dialogTitle}</DialogTitle>
          <DialogDescription className="flex gap-2 text-amber-800">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{m.dialogWarning}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="bx-secret-value">{m.secret}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="bx-secret-value"
                readOnly
                value={issued.secret}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={() => void copy(issued.secret)}>
                <Copy aria-hidden />
                {m.copySecret}
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bx-secret-url">{m.handlerUrl}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="bx-secret-url"
                readOnly
                value={url}
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="outline" onClick={() => void copy(url)}>
                <Copy aria-hidden />
                {m.copyUrl}
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {m.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EventTypesSection({ form }: { form: UseFormReturn<Bitrix24FormValues> }) {
  const m = useMessages().bx;
  return (
    <PanelSection id="bx-events-types" title={m.events.title}>
      <p className="text-sm text-muted-foreground">{m.events.hint}</p>
      <Controller
        control={form.control}
        name="eventTypes"
        render={({ field }) => {
          const toggle = (type: Bitrix24EventType, on: boolean) =>
            field.onChange(on ? [...field.value, type] : field.value.filter((t) => t !== type));
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                {EVENT_GROUPS.map((g) => (
                  <fieldset key={g.entity} className="space-y-2 rounded-lg border p-3">
                    <legend className="px-1 text-sm font-medium">
                      {m.events.entity[g.entity]}
                    </legend>
                    {([g.add, g.update] as const).map((type, i) => (
                      <div key={type} className="flex items-center gap-2">
                        <Checkbox
                          id={`bx-ev-${type}`}
                          checked={field.value.includes(type)}
                          onCheckedChange={(v) => toggle(type, v === true)}
                        />
                        <Label htmlFor={`bx-ev-${type}`}>
                          {m.events.entity[g.entity]}: {i === 0 ? m.events.add : m.events.update}
                        </Label>
                      </div>
                    ))}
                  </fieldset>
                ))}
              </div>
              {field.value.length === 0 ? (
                <p role="status" className="text-sm text-amber-800">
                  {m.events.none}
                </p>
              ) : null}
            </>
          );
        }}
      />
    </PanelSection>
  );
}

function MappingSection({ form }: { form: UseFormReturn<Bitrix24FormValues> }) {
  const m = useMessages().bx.mapping;
  const errors = form.formState.errors.mapping;
  return (
    <PanelSection id="bx-mapping" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.hint}</p>
      <p className="rounded-lg bg-muted/50 p-2.5 text-xs text-muted-foreground">{m.codeHelp}</p>
      <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
        {BITRIX24_MAPPING_KEYS.map((key) => (
          <FormField key={key} label={m.labels[key] ?? key} error={errors?.[key]}>
            <Input
              autoComplete="off"
              spellCheck={false}
              placeholder="UF_CRM_…"
              className="font-mono"
              {...form.register(`mapping.${key}`)}
            />
          </FormField>
        ))}
      </div>
    </PanelSection>
  );
}

function BranchSection({
  form,
  branches,
}: {
  form: UseFormReturn<Bitrix24FormValues>;
  branches: BranchOption[];
}) {
  const m = useMessages().bx.branch;
  const rows = useFieldArray({ control: form.control, name: 'branchRows' });
  const errors = form.formState.errors;
  return (
    <PanelSection id="bx-branch" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.hint}</p>
      <FormField label={m.field} error={errors.branchField} className="max-w-md">
        <Input
          autoComplete="off"
          spellCheck={false}
          placeholder="UF_CRM_…"
          className="font-mono"
          {...form.register('branchField')}
        />
      </FormField>
      {rows.fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{m.empty}</p>
      ) : (
        <ul className="space-y-3">
          {rows.fields.map((row, index) => (
            <li
              key={row.id}
              aria-label={m.rowLabel(index + 1)}
              className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start"
            >
              <FormField label={m.value} error={errors.branchRows?.[index]?.value}>
                <Input autoComplete="off" {...form.register(`branchRows.${index}.value`)} />
              </FormField>
              <Controller
                control={form.control}
                name={`branchRows.${index}.branchId`}
                render={({ field }) => (
                  <FormField label={m.target} error={errors.branchRows?.[index]?.branchId}>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={m.selectBranch} />
                      </SelectTrigger>
                      <SelectContent>
                        {branches.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                )}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="sm:mt-6"
                aria-label={`${m.remove}: ${m.rowLabel(index + 1)}`}
                onClick={() => rows.remove(index)}
              >
                <Trash2 aria-hidden />
                {m.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => rows.append({ value: '', branchId: '' })}
      >
        <Plus aria-hidden />
        {m.add}
      </Button>
      <Controller
        control={form.control}
        name="defaultBranchId"
        render={({ field }) => (
          <FormField label={m.defaultBranch} description={m.defaultHint} className="max-w-md">
            <Select
              value={field.value || NO_BRANCH}
              onValueChange={(v) => field.onChange(v === NO_BRANCH ? '' : v)}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_BRANCH}>{m.noDefault}</SelectItem>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        )}
      />
    </PanelSection>
  );
}

function ChildStatusSection({ form }: { form: UseFormReturn<Bitrix24FormValues> }) {
  const m = useMessages().bx.childStatus;
  return (
    <PanelSection id="bx-child-status" title={m.title}>
      <p className="text-sm text-muted-foreground">{m.hint}</p>
      <Controller
        control={form.control}
        name="childDefaultStatus"
        render={({ field }) => (
          <FormField label={m.label} className="max-w-md">
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BITRIX24_CHILD_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {m[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        )}
      />
    </PanelSection>
  );
}
