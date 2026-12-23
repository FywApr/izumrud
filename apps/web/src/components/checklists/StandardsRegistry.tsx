import { ControlledDateField } from '@/components/common/ControlledDateMonth';
import { zodResolver } from '@hookform/resolvers/zod';
import { PERMISSIONS, type StandardView } from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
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
import { Textarea } from '@/components/ui/textarea';
import { checklistsApi } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import { checklistKeys, DATE_RE } from './checklist-utils';
import type { ListFilters } from './list-filters';

interface CreateValues {
  code: string;
  title: string;
  description: string;
  body: string;
  effectiveFrom: string;
}

function CreateStandardDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const t = useMessages().cl.standards.create;
  const qc = useQueryClient();
  const schema = z.object({
    code: z.string().trim().min(1, t.codeRequired).max(64, t.codeTooLong),
    title: z.string().trim().min(1, t.titleRequired).max(255, t.titleTooLong),
    description: z.string().trim().max(4000, t.descriptionTooLong),
    body: z.string().trim().min(1, t.bodyRequired).max(100000, t.bodyTooLong),
    effectiveFrom: z.string().refine((v) => v === '' || DATE_RE.test(v), t.dateInvalid),
  });
  const form = useForm<CreateValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { code: '', title: '', description: '', body: '', effectiveFrom: '' },
  });
  const { errors } = form.formState;
  const mutation = useMutation({
    mutationFn: (v: CreateValues) =>
      checklistsApi.createStandard({
        code: v.code.trim(),
        title: v.title.trim(),
        body: v.body.trim(),
        ...(v.description.trim() ? { description: v.description.trim() } : {}),
        ...(v.effectiveFrom ? { effectiveFrom: v.effectiveFrom } : {}),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.standards });
      toast.success(t.done);
      onOpenChange(false);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl">
        <form
          onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.text}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t.code} required error={errors.code}>
              <Input maxLength={64} {...form.register('code')} />
            </FormField>
            <FormField label={t.effectiveFrom} error={errors.effectiveFrom}>
              <ControlledDateField control={form.control} name="effectiveFrom" />
            </FormField>
          </div>
          <FormField label={t.name} required error={errors.title}>
            <Input maxLength={255} {...form.register('title')} />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={2} maxLength={4000} {...form.register('description')} />
          </FormField>
          <FormField label={t.body} required error={errors.body}>
            <Textarea rows={8} maxLength={100000} {...form.register('body')} />
          </FormField>
          {mutation.error ? (
            <p role="alert" className="text-sm text-destructive">
              {actionErrorMessage(mutation.error, t.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {t.cancel}
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="standard-create-submit"
            >
              {mutation.isPending ? t.saving : t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface VersionValues {
  body: string;
  changeNote: string;
  effectiveFrom: string;
}

function VersionForm({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useMessages().cl.standards.version;
  const qc = useQueryClient();
  const schema = z.object({
    body: z.string().trim().min(1, t.bodyRequired).max(100000, t.bodyTooLong),
    changeNote: z.string().trim().max(2000, t.noteTooLong),
    effectiveFrom: z.string().refine((v) => v === '' || DATE_RE.test(v), t.dateInvalid),
  });
  const form = useForm<VersionValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { body: '', changeNote: '', effectiveFrom: '' },
  });
  const { errors } = form.formState;
  const mutation = useMutation({
    mutationFn: (v: VersionValues) =>
      checklistsApi.addStandardVersion(id, {
        body: v.body.trim(),
        ...(v.changeNote.trim() ? { changeNote: v.changeNote.trim() } : {}),
        ...(v.effectiveFrom ? { effectiveFrom: v.effectiveFrom } : {}),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.standards });
      await qc.invalidateQueries({ queryKey: checklistKeys.standard(id) });
      toast.success(t.done);
      onDone();
    },
  });
  return (
    <form
      onSubmit={form.handleSubmit((v) => mutation.mutate(v))}
      noValidate
      className="space-y-3 rounded-lg border p-3"
    >
      <h3 className="text-sm font-semibold">{t.title}</h3>
      <FormField label={t.body} required error={errors.body}>
        <Textarea rows={6} maxLength={100000} {...form.register('body')} />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t.changeNote} error={errors.changeNote}>
          <Input maxLength={2000} {...form.register('changeNote')} />
        </FormField>
        <FormField label={t.effectiveFrom} error={errors.effectiveFrom}>
          <ControlledDateField control={form.control} name="effectiveFrom" />
        </FormField>
      </div>
      {mutation.error ? (
        <p role="alert" className="text-sm text-destructive">
          {actionErrorMessage(mutation.error, t.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? t.saving : t.submit}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} disabled={mutation.isPending}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

function StandardDetailDialog({
  id,
  canManage,
  onOpenChange,
}: {
  id: string;
  canManage: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().cl.standards;
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const query = useQuery({
    queryKey: checklistKeys.standard(id),
    queryFn: () => checklistsApi.getStandard(id),
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => checklistsApi.setStandardArchived(id, archived),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: checklistKeys.standards });
    },
  });
  const s = query.data;
  const shown = s ? (s.versions.find((v) => v.version === picked) ?? s.versions[0]) : undefined;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{s ? `${s.code} · ${s.title}` : m.detail.title}</DialogTitle>
          <DialogDescription>{s?.description ?? m.detail.text}</DialogDescription>
        </DialogHeader>
        {query.isLoading ? <LoadingSkeleton variant="page" /> : null}
        {query.error ? (
          <ErrorState
            error={query.error}
            title={m.detail.loadError}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {s && shown ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge
                label={s.archived ? m.archived : m.active}
                tone={s.archived ? 'neutral' : 'success'}
              />
              <span className="text-sm text-muted-foreground">
                {m.detail.versionOf}: v{shown.version} · {m.detail.published}{' '}
                {formatDateTime(shown.publishedAt)}
                {shown.effectiveFrom
                  ? ` · ${m.detail.effective} ${formatDate(shown.effectiveFrom)}`
                  : ''}
              </span>
            </div>
            <nav aria-label={m.detail.versions}>
              <ul className="flex flex-wrap gap-1.5">
                {s.versions.map((v) => (
                  <li key={v.id}>
                    <Button
                      type="button"
                      size="sm"
                      variant={v.version === shown.version ? 'default' : 'outline'}
                      aria-pressed={v.version === shown.version}
                      onClick={() => setPicked(v.version)}
                    >
                      v{v.version}
                    </Button>
                  </li>
                ))}
              </ul>
            </nav>
            {shown.changeNote ? (
              <p className="text-sm text-muted-foreground">
                {m.detail.changeNote}: {shown.changeNote}
              </p>
            ) : null}
            <div
              className="max-h-[50dvh] overflow-y-auto rounded-lg border bg-muted/30 p-3 text-sm break-words whitespace-pre-wrap"
              tabIndex={0}
              aria-label={m.detail.body}
            >
              {shown.body}
            </div>
            {canManage ? (
              <div className="space-y-3">
                {adding ? (
                  <VersionForm id={id} onDone={() => setAdding(false)} />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {!s.archived ? (
                      <Button
                        type="button"
                        onClick={() => setAdding(true)}
                        data-testid="standard-add-version"
                      >
                        <Plus aria-hidden />
                        {m.version.open}
                      </Button>
                    ) : null}
                    <ConfirmDialog
                      title={s.archived ? m.restoreTitle : m.archiveTitle}
                      description={s.archived ? m.restoreText : m.archiveText}
                      confirmLabel={s.archived ? m.restore : m.archive}
                      onConfirm={async () => {
                        try {
                          await archive.mutateAsync(!s.archived);
                        } catch {
                          // ошибка показывается ниже
                        }
                      }}
                      trigger={
                        <Button type="button" variant="outline">
                          {s.archived ? m.restore : m.archive}
                        </Button>
                      }
                    />
                  </div>
                )}
                {archive.error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {actionErrorMessage(archive.error, m.archiveError)}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Реестр стандартов бренда (ТЗ 2.5.12): сетевой ресурс головного офиса. Версии неизменяемы, новая версия не
 * затирает прежние. Франчайзи видят реестр только для чтения.
 */
export function StandardsRegistry({
  filters,
  readOnly = false,
}: {
  filters: ListFilters;
  readOnly?: boolean;
}) {
  const m = useMessages().cl;
  const t = m.standards;
  const { canNetwork } = useAuth();
  const canManage = !readOnly && canNetwork(PERMISSIONS.STANDARDS_MANAGE);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const q = filters.get('q');
  const archived = canManage && filters.get('archived') === '1';
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [...checklistKeys.standards, { q, archived, page, pageSize }],
    queryFn: () => checklistsApi.listStandards({ q: q || undefined, archived, page, pageSize }),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<StandardView>[]>(
    () => [
      {
        id: 'code',
        header: t.columns.code,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.code}</span>,
      },
      {
        id: 'title',
        header: t.columns.title,
        cell: ({ row }) => (
          <button
            type="button"
            className="text-left font-semibold break-words hover:text-primary hover:underline"
            onClick={() => setOpenId(row.original.id)}
          >
            {row.original.title}
          </button>
        ),
      },
      {
        id: 'version',
        header: t.columns.version,
        cell: ({ row }) =>
          row.original.currentVersion ? (
            <span className="tabular-nums">v{row.original.currentVersion.version}</span>
          ) : (
            '—'
          ),
      },
      {
        id: 'effective',
        header: t.columns.effective,
        cell: ({ row }) => formatDate(row.original.currentVersion?.effectiveFrom),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.archived ? t.archived : t.active}
            tone={row.original.archived ? 'neutral' : 'success'}
          />
        ),
      },
      {
        id: 'open',
        header: () => <span className="sr-only">{t.columns.actions}</span>,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setOpenId(row.original.id)}
            aria-label={`${t.open}: ${row.original.title}`}
          >
            <Eye aria-hidden />
          </Button>
        ),
      },
    ],
    [t],
  );

  return (
    <div className="space-y-4">
      {!canManage ? (
        <p className="text-sm text-muted-foreground" data-testid="standards-readonly">
          {t.readOnlyNote}
        </p>
      ) : null}
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput
            className="flex-1"
            value={q}
            onChange={(v) => filters.set({ q: v })}
            placeholder={t.search}
            label={t.search}
          />
          {canManage ? (
            <Button onClick={() => setCreating(true)} data-testid="standard-create">
              <Plus aria-hidden />
              {t.createButton}
            </Button>
          ) : null}
        </div>
        {canManage ? (
          <FilterBar
            hasActiveFilters={archived}
            onReset={() => filters.set({ archived: undefined })}
          >
            <FilterSelect
              label={t.columns.status}
              value={archived ? '1' : '0'}
              onChange={(v) => filters.set({ archived: v === '1' ? '1' : undefined })}
              options={[
                { value: '0', label: t.active },
                { value: '1', label: t.withArchived },
              ]}
            />
          </FilterBar>
        ) : null}
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        emptyDescription={canManage ? t.emptyHint : t.emptyReadOnly}
        caption={m.tabs.standards}
        columnClassName={{ effective: 'hidden md:table-cell' }}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => filters.set({ page: String(p) })}
              onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: undefined })}
              entityLabel={t.entity}
            />
          ) : null
        }
      />
      {creating ? <CreateStandardDialog onOpenChange={setCreating} /> : null}
      {openId ? (
        <StandardDetailDialog
          id={openId}
          canManage={canManage}
          onOpenChange={(o) => !o && setOpenId(null)}
        />
      ) : null}
    </div>
  );
}
