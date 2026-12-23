import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  API_CLIENT_SCOPES,
  PERMISSIONS,
  type ApiClientIssued,
  type ApiClientScope,
  type ApiClientView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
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
import { apiClientsApi, registryKeys } from '@/shared/api/integrations-registry-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';
import { formatDateTime } from '@/shared/lib/format';

const TONE: Record<string, StatusTone> = {
  ACTIVE: 'success',
  REVOKED: 'neutral',
  EXPIRED: 'warning',
};
/** Swagger API; тег документации внешнего API — external-crm-api. */
export const API_DOCS_URL = '/api/docs';

/** Токен виден только в этом диалоге: в кэш запросов не попадает. */
function TokenDialog({ issued, onClose }: { issued: ApiClientIssued; onClose: () => void }) {
  const t = useMessages().reg.apiClients;
  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.token);
      toast.success(t.copied);
    } catch {
      toast.error(t.copyFailed);
    }
  }
  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t.tokenTitle}</DialogTitle>
          <DialogDescription>{issued.name}</DialogDescription>
        </DialogHeader>
        <p
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          {t.tokenWarning}
        </p>
        <div className="space-y-1">
          <label htmlFor="api-token" className="text-sm font-medium">
            {t.tokenLabel}
          </label>
          <Input id="api-token" readOnly value={issued.token} className="font-mono" />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => void copy()}>
            <Copy aria-hidden />
            {t.copy}
          </Button>
          <Button type="button" onClick={onClose}>
            {t.done}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IssueDialog({
  organizationId,
  onOpenChange,
  onIssued,
}: {
  organizationId: string;
  onOpenChange: (o: boolean) => void;
  onIssued: (i: ApiClientIssued) => void;
}) {
  const t = useMessages().reg.apiClients;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t.validation.name).max(120, t.validation.nameMax),
        scopes: z.array(z.enum(API_CLIENT_SCOPES)).min(1, t.validation.scopes),
        expires: z.string().refine((v) => !v || v >= todayInAlmaty(), {
          message: t.validation.expiresPast,
        }),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', scopes: [], expires: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      apiClientsApi.issue({
        organizationId,
        name: v.name,
        scopes: v.scopes,
        ...(v.expires ? { expiresAt: `${v.expires}T23:59:00+05:00` } : {}),
      }),
    onSuccess: (issued) => {
      void qc.invalidateQueries({ queryKey: registryKeys.apiClients(organizationId) });
      onOpenChange(false);
      onIssued(issued);
    },
    onError: (e) => setError(actionErrorMessage(e, t.issueFailed)),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.issueTitle}</DialogTitle>
          <DialogDescription>{t.issueDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.fields.name} required error={form.formState.errors.name}>
            <Input autoComplete="off" {...form.register('name')} />
          </FormField>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t.fields.scopes}</legend>
            <Controller
              control={form.control}
              name="scopes"
              render={({ field }) => (
                <div className="space-y-1.5">
                  {API_CLIENT_SCOPES.map((s: ApiClientScope) => (
                    <div key={s} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`scope-${s}`}
                        checked={field.value.includes(s)}
                        onCheckedChange={(c) =>
                          field.onChange(
                            c ? [...field.value, s] : field.value.filter((x) => x !== s),
                          )
                        }
                      />
                      <label htmlFor={`scope-${s}`}>
                        {t.scopeLabels[s]}{' '}
                        <code className="text-xs text-muted-foreground">{s}</code>
                      </label>
                    </div>
                  ))}
                </div>
              )}
            />
            {form.formState.errors.scopes ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {form.formState.errors.scopes.message}
              </p>
            ) : null}
          </fieldset>
          <FormField label={t.fields.expires} error={form.formState.errors.expires}>
            <ControlledDateField control={form.control} name="expires" />
          </FormField>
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
              {mutation.isPending ? t.submitting : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Ключи внешнего API франчайзи (ТЗ 2.5.10): выпуск, ротация, отзыв; токен показывается один раз. */
export function ApiClientsPage() {
  const t = useMessages().reg.apiClients;
  const m = useMessages().reg;
  const qc = useQueryClient();
  const scope = useOrganizationScope(PERMISSIONS.API_CLIENTS_MANAGE);
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<ApiClientIssued | null>(null);
  const organizationId = scope.organizationId;
  const query = useQuery({
    queryKey: registryKeys.apiClients(organizationId),
    queryFn: () => apiClientsApi.list(organizationId),
    enabled: organizationId !== '',
  });
  const refresh = () =>
    void qc.invalidateQueries({ queryKey: registryKeys.apiClients(organizationId) });
  const rotate = useMutation({
    mutationFn: (id: string) => apiClientsApi.rotate(id),
    onSuccess: (r) => {
      refresh();
      setIssued(r);
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.rotateFailed)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => apiClientsApi.revoke(id),
    onSuccess: () => {
      toast.success(t.revoked);
      refresh();
    },
    onError: (e) => toast.error(actionErrorMessage(e, t.revokeFailed)),
  });
  const columns = useMemo<DataTableColumn<ApiClientView>[]>(
    () => [
      { id: 'name', header: t.name, cell: ({ row }) => <b>{row.original.name}</b> },
      {
        id: 'prefix',
        header: t.prefix,
        cell: ({ row }) => <code>{row.original.keyPrefix}</code>,
      },
      {
        id: 'scopes',
        header: t.scopes,
        cell: ({ row }) => (
          <span className="block min-w-40">
            {row.original.scopes.map((s) => t.scopeLabels[s] ?? s).join(', ')}
          </span>
        ),
      },
      {
        id: 'expires',
        header: t.expires,
        cell: ({ row }) =>
          row.original.expiresAt ? formatDateTime(row.original.expiresAt) : t.noExpiry,
      },
      {
        id: 'used',
        header: t.lastUsed,
        cell: ({ row }) =>
          row.original.lastUsedAt ? formatDateTime(row.original.lastUsedAt) : t.never,
      },
      {
        id: 'status',
        header: t.status,
        cell: ({ row }) => (
          <StatusBadge
            label={t.statuses[row.original.status] ?? row.original.status}
            tone={TONE[row.original.status] ?? 'neutral'}
          />
        ),
      },
      {
        id: 'actions',
        header: t.actions,
        cell: ({ row }) =>
          row.original.status === 'REVOKED' ? null : (
            <div className="flex gap-1">
              <ConfirmDialog
                title={t.rotateTitle}
                description={t.rotateText}
                confirmLabel={t.rotate}
                onConfirm={() => rotate.mutateAsync(row.original.id).catch(() => undefined)}
                trigger={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={t.rotateLabel(row.original.name)}
                  >
                    {t.rotate}
                  </Button>
                }
              />
              <ConfirmDialog
                destructive
                title={t.revokeTitle}
                description={t.revokeText}
                confirmLabel={t.revoke}
                onConfirm={() => revoke.mutateAsync(row.original.id).catch(() => undefined)}
                trigger={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={t.revokeLabel(row.original.name)}
                  >
                    {t.revoke}
                  </Button>
                }
              />
            </div>
          ),
      },
    ],
    [t, rotate, revoke],
  );
  let body;
  if (scope.isLoading) body = <LoadingSkeleton variant="table" />;
  else if (scope.error)
    body = <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />;
  else if (organizationId === '') body = <EmptyState title={m.noOrganizations} />;
  else
    body = (
      <DataTable
        columns={columns}
        data={query.data}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={t.caption}
      />
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t.title}</h1>
          <p className="text-sm text-muted-foreground">{t.description}</p>
          <a
            href={API_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 inline-flex items-center gap-1 text-sm text-primary hover:underline"
          >
            {t.docs}
            <ExternalLink className="size-3.5" aria-hidden />
            <span className="sr-only">({t.docsHint})</span>
          </a>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <OrganizationSelect scope={scope} />
          <Button
            type="button"
            disabled={organizationId === ''}
            onClick={() => setIssuing(true)}
            data-testid="api-client-issue"
          >
            <Plus aria-hidden />
            {t.issue}
          </Button>
        </div>
      </div>
      {body}
      {issuing ? (
        <IssueDialog
          organizationId={organizationId}
          onOpenChange={setIssuing}
          onIssued={setIssued}
        />
      ) : null}
      {issued ? <TokenDialog issued={issued} onClose={() => setIssued(null)} /> : null}
    </div>
  );
}
