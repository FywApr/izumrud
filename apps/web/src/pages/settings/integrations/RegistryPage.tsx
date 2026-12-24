import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  REGISTRY_PROVIDERS,
  type RegistryCheckResult,
  type RegistryEntryView,
  type RegistryLogRow,
  type RegistryProvider,
  type RegistryStatus,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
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
import { Textarea } from '@/components/ui/textarea';
import { registryApi, registryKeys } from '@/shared/api/integrations-registry-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { logActionLabel, logStatusLabel, providerLabel } from './registry-labels';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const TONE: Record<RegistryStatus, StatusTone> = {
  NOT_CONNECTED: 'neutral',
  CONFIGURED: 'info',
  ACTIVE: 'success',
  ERROR: 'danger',
  DISABLED: 'neutral',
};
/** Разделы настройки провайдеров со своим интерфейсом (путь из контракта — путь API, в UI свои маршруты). */
const SECTION: Partial<Record<RegistryProvider, string>> = {
  AMOCRM: '/settings/integrations',
  BITRIX24: '/settings/integrations/bitrix24',
  FRANCHISE_API: '/settings/integrations/api-clients',
};
const ALL = '__all__';

const parseLines = (text: string): Record<string, string> | null => {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf('=');
    if (i < 1) return null;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
};

function SettingsDialog({
  entry,
  onOpenChange,
}: {
  entry: RegistryEntryView;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useMessages().reg.settings;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [clear, setClear] = useState<string[]>([]);
  const schema = useMemo(
    () =>
      z.object({
        baseUrl: z
          .string()
          .trim()
          .refine((v) => {
            if (!v) return true;
            try {
              const u = new URL(v);
              return u.protocol === 'https:' && !u.username && !u.password;
            } catch {
              return false;
            }
          }, t.baseUrlInvalid),
        settingsText: z.string().refine((v) => parseLines(v) !== null, t.settingsInvalid),
        secrets: z.array(
          z.object({
            name: z.string().trim().min(1, t.secretNameRequired).max(60),
            value: z.string().min(1, t.secretValueRequired),
          }),
        ),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      baseUrl: entry.baseUrl ?? '',
      settingsText: Object.entries(entry.settings)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join('\n'),
      secrets: [],
    },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'secrets' });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      registryApi.update(entry.provider, {
        organizationId: entry.organizationId,
        baseUrl: v.baseUrl || null,
        settings: parseLines(v.settingsText) ?? {},
        ...(v.secrets.length
          ? { secrets: Object.fromEntries(v.secrets.map((s) => [s.name.trim(), s.value])) }
          : {}),
        ...(clear.length ? { clearSecretKeys: clear } : {}),
      }),
    onSuccess: () => {
      toast.success(t.saved);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.saveFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.title(entry.label)}</DialogTitle>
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
          <FormField label={t.baseUrl} error={form.formState.errors.baseUrl}>
            <Input inputMode="url" autoComplete="off" {...form.register('baseUrl')} />
          </FormField>
          <FormField
            label={t.settingsLines}
            description={t.settingsHint}
            error={form.formState.errors.settingsText}
          >
            <Textarea rows={3} {...form.register('settingsText')} />
          </FormField>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t.secretsTitle}</legend>
            {entry.secrets.length > 0 ? (
              <ul className="space-y-1" aria-label={t.existing}>
                {entry.secrets.map((s) => (
                  <li key={s.key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id={`clear-${s.key}`}
                      aria-label={t.clear(s.key)}
                      checked={clear.includes(s.key)}
                      onCheckedChange={(c) =>
                        setClear((p) => (c ? [...p, s.key] : p.filter((k) => k !== s.key)))
                      }
                    />
                    <label htmlFor={`clear-${s.key}`}>
                      <code>{s.key}</code> <span aria-hidden>{t.masked}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : null}
            {fields.map((f, i) => (
              <div key={f.id} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
                <FormField label={t.secretName} error={form.formState.errors.secrets?.[i]?.name}>
                  <Input autoComplete="off" {...form.register(`secrets.${i}.name`)} />
                </FormField>
                <FormField label={t.secretValue} error={form.formState.errors.secrets?.[i]?.value}>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    {...form.register(`secrets.${i}.value`)}
                  />
                </FormField>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mt-6"
                  aria-label={t.removeSecretRow}
                  onClick={() => remove(i)}
                >
                  <X aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => append({ name: '', value: '' })}
            >
              <Plus aria-hidden />
              {t.addSecret}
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
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? t.saving : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProviderCard({ entry, canManage }: { entry: RegistryEntryView; canManage: boolean }) {
  const t = useMessages().reg.registry;
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<RegistryCheckResult | null>(null);
  const check = useMutation({
    mutationFn: () => registryApi.check(entry.provider, entry.organizationId),
    onSuccess: (r) => {
      setResult(r);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.checkError)),
  });
  const toggle = useMutation({
    mutationFn: () =>
      registryApi.update(entry.provider, {
        organizationId: entry.organizationId,
        enabled: entry.status === 'DISABLED',
      }),
    onSuccess: () => {
      toast.success(t.toggled);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.toggleFailed)),
  });
  const section = SECTION[entry.provider];
  const label = entry.statusLabel;
  const noAdapter = !entry.adapterImplemented;
  return (
    <li
      className="surface flex flex-col gap-3 p-4"
      aria-label={t.card(entry.label)}
      data-testid={`provider-${entry.provider}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">{entry.label}</h3>
          <p className="text-xs text-muted-foreground">{t.kinds[entry.kind] ?? entry.kind}</p>
        </div>
        <StatusBadge label={label} tone={TONE[entry.status]} />
      </div>
      {entry.unavailableReason ? (
        <p className="text-xs text-muted-foreground">{entry.unavailableReason}</p>
      ) : null}
      {noAdapter &&
      !entry.lastCheckedAt &&
      !entry.lastErrorAt &&
      !entry.baseUrl &&
      entry.secrets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noAdapterStatus}</p>
      ) : (
        <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[11px] text-muted-foreground">{t.lastSuccess}</dt>
            <dd>{entry.lastSuccessAt ? formatDateTime(entry.lastSuccessAt) : t.never}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">{t.lastChecked}</dt>
            <dd>{entry.lastCheckedAt ? formatDateTime(entry.lastCheckedAt) : t.never}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-[11px] text-muted-foreground">{t.lastError}</dt>
            <dd className="break-words">
              {entry.lastErrorAt
                ? `${formatDateTime(entry.lastErrorAt)}${entry.lastError ? ` — ${entry.lastError}` : ''}`
                : t.never}
            </dd>
          </div>
          {entry.baseUrl ? (
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">{t.baseUrl}</dt>
              <dd className="break-all">{entry.baseUrl}</dd>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <dt className="text-[11px] text-muted-foreground">{t.secrets}</dt>
            <dd>
              {entry.secrets.length === 0 ? (
                t.secretsNone
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {entry.secrets.map((s) => (
                    <li key={s.key} className="rounded border px-1.5 py-0.5 text-xs">
                      <code>{s.key}</code> <span aria-hidden>{s.masked}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
          {entry.queue ? (
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-muted-foreground">{t.queue}</dt>
              <dd>{t.queueText(entry.queue.pending, entry.queue.failedRetry, entry.queue.dead)}</dd>
            </div>
          ) : null}
        </dl>
      )}
      {result ? (
        <p
          role="status"
          className="rounded-lg border bg-muted/40 p-2 text-sm"
          data-testid={`check-${entry.provider}`}
        >
          <span className="font-medium">
            {result.state === 'NOT_AVAILABLE'
              ? t.notAvailable
              : result.state === 'OK'
                ? t.checkOk
                : t.checkError}
            .
          </span>{' '}
          {result.message}
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {section ? (
          <Button asChild variant="link" size="sm" className="px-0">
            <Link to={section}>{t.settings}</Link>
          </Button>
        ) : canManage ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            {t.settings}
          </Button>
        ) : null}
        {canManage ? (
          <>
            {noAdapter ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="inline-flex rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled
                      aria-label={`${t.check}. ${t.checkUnavailable}`}
                      className="pointer-events-none"
                    >
                      {t.check}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{t.checkUnavailable}</TooltipContent>
              </Tooltip>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={check.isPending}
                onClick={() => check.mutate()}
              >
                {check.isPending ? t.checking : t.check}
              </Button>
            )}
            {!section && entry.status !== 'NOT_CONNECTED' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate()}
              >
                {entry.status === 'DISABLED' ? t.enable : t.disable}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {editing ? <SettingsDialog entry={entry} onOpenChange={setEditing} /> : null}
    </li>
  );
}

function Journal({ organizationId, canManage }: { organizationId: string; canManage: boolean }) {
  const m = useMessages();
  const t = m.reg.log;
  const qc = useQueryClient();
  const [provider, setProvider] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const params = {
    organizationId,
    provider: (provider || undefined) as RegistryProvider | undefined,
    page,
    pageSize,
  };
  const query = useQuery({
    queryKey: registryKeys.log(params),
    queryFn: () => registryApi.log(params),
  });
  const retry = useMutation({
    mutationFn: (id: string) => registryApi.retryEvent(id),
    onSuccess: () => {
      toast.success(t.retried);
      void qc.invalidateQueries({ queryKey: registryKeys.all });
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.retryFailed)),
  });
  const columns = useMemo<DataTableColumn<RegistryLogRow>[]>(
    () => [
      {
        id: 'when',
        header: t.when,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'provider',
        header: t.provider,
        cell: ({ row }) => (row.original.provider ? providerLabel(row.original.provider) : '—'),
      },
      {
        id: 'action',
        header: t.action,
        cell: ({ row }) => logActionLabel(row.original.action, m),
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => logStatusLabel(row.original.status, m),
      },
      {
        id: 'error',
        header: t.error,
        cell: ({ row }) => (
          <span className="block min-w-40 break-words">{row.original.error ?? '—'}</span>
        ),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t.actions,
              cell: ({ row }: { row: { original: RegistryLogRow } }) =>
                row.original.outboxEventId && row.original.status.startsWith('FAILED') ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={retry.isPending}
                    aria-label={t.retryLabel(row.original.action)}
                    onClick={() => retry.mutate(row.original.outboxEventId as string)}
                  >
                    {t.retry}
                  </Button>
                ) : null,
            } satisfies DataTableColumn<RegistryLogRow>,
          ]
        : []),
    ],
    [t, m, canManage, retry],
  );
  return (
    <section className="space-y-3" aria-labelledby="reg-log">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="reg-log" className="text-base font-semibold">
          {t.title}
        </h2>
        <FilterSelect
          label={t.providerFilter}
          value={provider || ALL}
          onChange={(v) => {
            setProvider(v === ALL ? '' : v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: t.allProviders },
            ...REGISTRY_PROVIDERS.map((p) => ({ value: p, label: providerLabel(p) })),
          ]}
        />
      </div>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.caption}
        footer={
          query.data && query.data.meta.total > 0 ? (
            <Pagination
              page={page}
              pageSize={pageSize}
              total={query.data.meta.total}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              entityLabel={t.entity}
            />
          ) : undefined
        }
      />
    </section>
  );
}

/** «Реестр интеграций» (ТЗ 2.5.15): провайдеры организации, проверка соединения, журнал и ручной повтор. */
export function RegistryPage() {
  const m = useMessages();
  const t = m.reg.registry;
  const { can } = useAuth();
  const scope = useOrganizationScope(PERMISSIONS.INTEGRATIONS_REGISTRY_READ);
  const canManage = can(PERMISSIONS.INTEGRATIONS_REGISTRY_MANAGE);
  const query = useQuery({
    queryKey: registryKeys.list(scope.organizationId),
    queryFn: () => registryApi.list(scope.organizationId),
    enabled: scope.organizationId !== '',
  });
  let body;
  if (scope.isLoading) body = <LoadingSkeleton variant="card" />;
  else if (scope.error)
    body = <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />;
  else if (scope.organizationId === '') body = <EmptyState title={m.reg.noOrganizations} />;
  else if (query.isLoading) body = <LoadingSkeleton variant="card" />;
  else if (query.isError)
    body = (
      <ErrorState error={query.error} title={t.loadError} onRetry={() => void query.refetch()} />
    );
  else
    body = (
      <>
        <ul className="grid gap-4 lg:grid-cols-2" data-testid="registry-providers">
          {(query.data ?? []).map((e) => (
            <ProviderCard key={e.provider} entry={e} canManage={canManage} />
          ))}
        </ul>
        <Journal organizationId={scope.organizationId} canManage={canManage} />
      </>
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.description}</p>
        </div>
        <OrganizationSelect scope={scope} />
      </div>
      {body}
    </div>
  );
}
