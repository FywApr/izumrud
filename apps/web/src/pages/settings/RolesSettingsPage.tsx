import { zodResolver } from '@hookform/resolvers/zod';
import {
  PERMISSIONS,
  ROLE_CODE_PATTERN,
  type PermissionCatalogView,
  type PermissionCode,
  type RoleView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { UnsavedChangesGuard } from '@/components/children-parents/UnsavedChangesGuard';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { actionErrorMessage } from '@/components/franchise/franchise-utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import { accessApi } from '@/shared/api/endpoints';
import type { ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { cn } from '@/lib/utils';

const ROLES_KEY = ['access', 'roles'] as const;
const CATALOG_KEY = ['access', 'permission-catalog'] as const;

function CreateRoleDialog({
  onOpenChange,
  onCreated,
}: {
  onOpenChange: (open: boolean) => void;
  onCreated: (role: RoleView) => void;
}) {
  const t = useMessages().fg.roles;
  const m = useMessages();
  const common = m.common;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        code: z.string().trim().regex(ROLE_CODE_PATTERN, t.codeInvalid),
        name: z.string().trim().min(1, t.nameRequired).max(120),
        description: z.string().trim().max(500),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { code: '', name: '', description: '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      accessApi.createRole({
        code: v.code,
        name: v.name,
        ...(v.description ? { description: v.description } : {}),
      }),
    onSuccess: async (role) => {
      toast.success(t.created);
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
      onCreated(role);
      onOpenChange(false);
    },
    onError: (e) => setError(actionErrorMessage(e, t.saveFailed)),
  });
  const errors = form.formState.errors;
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.createTitle}</DialogTitle>
          <DialogDescription>{t.createDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          <FormField label={t.code} required error={errors.code} description={t.codeHint}>
            <Input autoComplete="off" spellCheck={false} {...form.register('code')} />
          </FormField>
          <FormField label={t.name} required error={errors.name}>
            <Input autoComplete="off" {...form.register('name')} />
          </FormField>
          <FormField label={t.description} error={errors.description}>
            <Textarea rows={2} {...form.register('description')} />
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
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              {common.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="role-create-submit">
              {mutation.isPending ? m.fr.common.saving : t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleDetailsForm({ role, editable }: { role: RoleView; editable: boolean }) {
  const t = useMessages().fg.roles;
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t.nameRequired).max(120),
        description: z.string().trim().max(500),
      }),
    [t],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: role.name, description: role.description ?? '' },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      accessApi.updateRole(role.id, { name: v.name, description: v.description || null }),
    onSuccess: async () => {
      toast.success(t.detailsSaved);
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
    onError: (e) => setError(actionErrorMessage(e, t.saveFailed)),
  });
  const errors = form.formState.errors;
  return (
    <form
      noValidate
      className="space-y-3"
      aria-label={t.detailsTitle}
      onSubmit={form.handleSubmit((v) => {
        setError(null);
        mutation.mutate(v);
      })}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t.name} required error={errors.name}>
          <Input autoComplete="off" disabled={!editable} {...form.register('name')} />
        </FormField>
        <FormField label={t.description} error={errors.description}>
          <Input autoComplete="off" disabled={!editable} {...form.register('description')} />
        </FormField>
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {editable ? (
        <Button type="submit" size="sm" variant="outline" disabled={mutation.isPending}>
          {t.saveDetails}
        </Button>
      ) : null}
    </form>
  );
}

function PermissionMatrix({
  catalog,
  selected,
  editable,
  onChange,
}: {
  catalog: PermissionCatalogView;
  selected: ReadonlySet<string>;
  editable: boolean;
  onChange: (next: Set<string>) => void;
}) {
  const t = useMessages().fg.roles;
  const [filter, setFilter] = useState('');
  // Модули свёрнуты по умолчанию; поиск раскрывает группы с совпадениями.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const q = filter.trim().toLowerCase();
  const groups = catalog.groups
    .map((g) => ({
      ...g,
      visible: q
        ? g.permissions.filter(
            (p) => p.code.toLowerCase().includes(q) || p.description.toLowerCase().includes(q),
          )
        : g.permissions,
    }))
    .filter((g) => g.visible.length > 0);
  const isOpen = (module: string) => q !== '' || open.has(module);
  const toggleOpen = (module: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(module)) next.delete(module);
      else next.add(module);
      return next;
    });
  const toggle = (code: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(code);
    else next.delete(code);
    onChange(next);
  };
  const toggleGroup = (codes: string[], on: boolean) => {
    const next = new Set(selected);
    for (const c of codes) {
      if (on) next.add(c);
      else next.delete(c);
    }
    onChange(next);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-auto">
          <label className="sr-only" htmlFor="perm-filter">
            {t.filter}
          </label>
          <Input
            id="perm-filter"
            type="search"
            placeholder={t.filter}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen(new Set(catalog.groups.map((g) => g.module)))}
        >
          {t.expandAll}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(new Set())}>
          {t.collapseAll}
        </Button>
      </div>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.nothingFound}</p>
      ) : null}
      <div className="space-y-3">
        {groups.map((g) => {
          const all = g.permissions.map((p) => p.code as string);
          const count = all.filter((c) => selected.has(c)).length;
          const state: boolean | 'indeterminate' =
            count === 0 ? false : count === all.length ? true : 'indeterminate';
          const gid = `grp-${g.module}`;
          const panelId = `${gid}-panel`;
          const expanded = isOpen(g.module);
          const Icon = expanded ? ChevronDown : ChevronRight;
          return (
            <fieldset
              key={g.module}
              className="min-w-0 rounded-xl border p-3"
              data-testid={`perm-group-${g.module}`}
            >
              <legend className="sr-only">{g.module}</legend>
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <Checkbox
                  id={gid}
                  checked={state}
                  disabled={!editable}
                  aria-label={t.selectAllIn(g.module)}
                  onCheckedChange={(v) => toggleGroup(all, v === true)}
                />
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  aria-label={t.groupToggle(g.module)}
                  onClick={() => toggleOpen(g.module)}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold break-all">{g.module}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {t.selectedOfTotal(count, all.length)}
                  </span>
                </button>
                {g.featureLabel ? (
                  <span className="min-w-0 rounded-md bg-accent px-2 py-0.5 text-xs font-medium break-words text-accent-foreground">
                    {t.packageFeature(g.featureLabel)}
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">{t.coreModule}</span>
                )}
              </div>
              {expanded ? (
                <ul id={panelId} className="mt-2 grid gap-x-4 gap-y-2 md:grid-cols-2">
                  {g.visible.map((p) => {
                    const id = `perm-${p.code}`;
                    return (
                      <li key={p.code} className="flex min-w-0 items-start gap-2">
                        <Checkbox
                          id={id}
                          className="mt-0.5"
                          checked={selected.has(p.code)}
                          disabled={!editable}
                          onCheckedChange={(v) => toggle(p.code, v === true)}
                        />
                        <label htmlFor={id} className="min-w-0 text-sm leading-snug">
                          <span className="block">{p.description}</span>
                          <span className="block font-mono text-[11px] break-all text-muted-foreground">
                            {p.code}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}

function RoleEditor({
  role,
  canManage,
  onDeleted,
  onDirtyChange,
}: {
  role: RoleView;
  canManage: boolean;
  onDeleted: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useMessages().fg.roles;
  const qc = useQueryClient();
  const editable = canManage && !role.isSystem;
  const catalog = useQuery<PermissionCatalogView, ApiError>({
    queryKey: CATALOG_KEY,
    queryFn: accessApi.permissionCatalog,
  });
  const [draft, setDraft] = useState<Set<string>>(() => new Set(role.permissions));
  const [error, setError] = useState<string | null>(null);
  const original = useMemo(() => new Set<string>(role.permissions), [role.permissions]);
  const dirty = draft.size !== original.size || [...draft].some((c) => !original.has(c));
  const canEdit = editable;
  useEffect(() => {
    onDirtyChange(canEdit && dirty);
  }, [canEdit, dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  const save = useMutation({
    mutationFn: () => accessApi.setRolePermissions(role.id, [...draft] as PermissionCode[]),
    onSuccess: async (saved) => {
      toast.success(t.permissionsSaved);
      setDraft(new Set(saved.permissions));
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
    },
    onError: (e) => setError(actionErrorMessage(e, t.saveFailed)),
  });
  const remove = useMutation({
    mutationFn: () => accessApi.deleteRole(role.id),
    onSuccess: async () => {
      toast.success(t.deleted);
      await qc.invalidateQueries({ queryKey: ROLES_KEY });
      onDeleted();
    },
    onError: (e) => setError(actionErrorMessage(e, t.saveFailed)),
  });
  return (
    <section className="surface min-w-0 space-y-4 p-4 sm:p-5" aria-label={role.name}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{role.name}</h2>
          <p className="font-mono text-xs text-muted-foreground">{role.code}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            label={role.isSystem ? t.systemBadge : t.customBadge}
            tone={role.isSystem ? 'neutral' : 'info'}
          />
          {editable ? (
            <ConfirmDialog
              destructive
              title={t.deleteTitle(role.name)}
              description={t.deleteText}
              confirmLabel={t.delete}
              onConfirm={async () => {
                try {
                  await remove.mutateAsync();
                } catch {
                  // ошибка показана под заголовком
                }
              }}
              trigger={
                <Button type="button" variant="outline" size="sm" data-testid="role-delete">
                  <Trash2 aria-hidden />
                  {t.delete}
                </Button>
              }
            />
          ) : null}
        </div>
      </div>
      {role.isSystem ? (
        <p
          role="note"
          className="rounded-lg border bg-muted/40 p-3 text-sm"
          data-testid="role-system-note"
        >
          {t.systemNote}
        </p>
      ) : !canManage ? (
        <p role="note" className="rounded-lg border bg-muted/40 p-3 text-sm">
          {t.readOnlyNote}
        </p>
      ) : (
        <p
          role="note"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          data-testid="role-effect-warning"
        >
          {t.effectWarning}
        </p>
      )}
      <RoleDetailsForm
        key={`${role.id}:${role.name}:${role.description}`}
        role={role}
        editable={editable}
      />
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive" data-testid="role-error">
          {error}
        </p>
      ) : null}
      <h3 className="text-base font-semibold">{t.matrixTitle}</h3>
      <p className="text-xs text-muted-foreground">{t.matrixHint}</p>
      {catalog.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {catalog.isError ? (
        <ErrorState
          error={catalog.error}
          title={t.catalogError}
          onRetry={() => void catalog.refetch()}
        />
      ) : null}
      {catalog.data ? (
        <PermissionMatrix
          catalog={catalog.data}
          selected={draft}
          editable={editable}
          onChange={(next) => {
            setError(null);
            setDraft(next);
          }}
        />
      ) : null}
      {editable ? (
        <div
          className={cn(
            'sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center gap-2 border-t bg-card/95 px-4 py-3 shadow-[0_-4px_8px_-6px_rgba(0,0,0,0.15)] backdrop-blur sm:-mx-5 sm:-mb-5 sm:px-5',
          )}
        >
          <Button
            type="button"
            disabled={!dirty || save.isPending}
            onClick={() => {
              setError(null);
              save.mutate();
            }}
            data-testid="role-save-permissions"
          >
            {t.savePermissions}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || save.isPending}
            onClick={() => setDraft(new Set(original))}
          >
            {t.resetChanges}
          </Button>
          <span
            role="status"
            className={cn(
              'text-xs',
              dirty ? 'font-medium text-amber-800' : 'text-muted-foreground',
            )}
          >
            {dirty ? t.unsaved : t.noChanges}
          </span>
        </div>
      ) : null}
    </section>
  );
}

export function RolesSettingsPage() {
  const m = useMessages();
  const t = m.fg.roles;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.ACCESS_MANAGE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const roles = useQuery<RoleView[], ApiError>({ queryKey: ROLES_KEY, queryFn: accessApi.roles });
  const requestSelect = (id: string | null) => {
    if (id === selectedId) return;
    if (dirty) setPendingId(id ?? '');
    else setSelectedId(id);
  };
  const selected = roles.data?.find((r) => r.id === selectedId) ?? null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t.selectRole}</p>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
            data-testid="role-create"
          >
            <Plus aria-hidden />
            {t.create}
          </Button>
        ) : null}
      </div>
      {roles.isLoading ? <LoadingSkeleton variant="table" /> : null}
      {roles.isError ? (
        <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />
      ) : null}
      {roles.data && roles.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.emptyRoles}</p>
      ) : null}
      {roles.data && roles.data.length > 0 ? (
        <div className="grid gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="min-w-0 xl:hidden">
            <label htmlFor="role-select" className="mb-1 block text-sm font-medium">
              {t.selectRoleLabel}
            </label>
            <div className="relative">
              <select
                id="role-select"
                value={selectedId ?? ''}
                onChange={(e) => requestSelect(e.target.value || null)}
                className="h-10 w-full min-w-0 appearance-none rounded-lg border border-input bg-card px-3 pr-8 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="">{t.selectRolePlaceholder}</option>
                {roles.data.map((r) => (
                  <option key={r.id} value={r.id}>
                    {`${r.name} (${r.code})`}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          </div>
          <nav aria-label={t.listTitle} className="hidden xl:block">
            <ul className="space-y-1.5">
              {roles.data.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    aria-pressed={r.id === selectedId}
                    onClick={() => requestSelect(r.id)}
                    className={cn(
                      'w-full rounded-lg border bg-card px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      r.id === selectedId && 'border-primary bg-accent',
                    )}
                  >
                    <span className="block text-sm font-medium break-words">{r.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{r.code}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {r.isSystem ? t.systemBadge : t.customBadge}
                      <span aria-hidden>·</span>
                      {t.permissionsCount(r.permissions.length)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          {selected ? (
            <RoleEditor
              key={selected.id}
              role={selected}
              canManage={canManage}
              onDeleted={() => setSelectedId(null)}
              onDirtyChange={setDirty}
            />
          ) : null}
        </div>
      ) : null}
      <UnsavedChangesGuard when={dirty} />
      <AlertDialog open={pendingId !== null} onOpenChange={(o) => !o && setPendingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.switchTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.switchText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.switchStay}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={() => {
                setSelectedId(pendingId || null);
                setDirty(false);
                setPendingId(null);
              }}
            >
              {t.switchLeave}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {createOpen ? (
        <CreateRoleDialog onOpenChange={setCreateOpen} onCreated={(r) => requestSelect(r.id)} />
      ) : null}
    </div>
  );
}
