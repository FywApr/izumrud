import { PERMISSIONS } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Pencil, Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { FieldSelect } from '../FieldSelect';

interface Item {
  id: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  parentId?: string | null;
}

type Kind = 'departments' | 'positions';

function EditDialog({
  kind,
  item,
  items,
  organizationId,
  onOpenChange,
}: {
  kind: Kind;
  item: Item | null;
  items: Item[];
  organizationId?: string;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages();
  const t = m.emp.settings;
  const queryClient = useQueryClient();
  const [name, setName] = useState(item?.name ?? '');
  const [parentId, setParentId] = useState(item?.parentId ?? '');
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const trimmed = name.trim();
      if (kind === 'departments') {
        return item
          ? employeesApi.updateDepartment(item.id, { name: trimmed, parentId: parentId || null })
          : employeesApi.createDepartment({
              name: trimmed,
              parentId: parentId || undefined,
              organizationId,
            });
      }
      return item
        ? employeesApi.updatePosition(item.id, { name: trimmed })
        : employeesApi.createPosition({ name: trimmed, organizationId });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      toast.success(item ? t.saved : t.created);
      onOpenChange(false);
    },
    onError: (e) => setError(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? t.edit : t.add}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <FormField label={t.name} required error={name.trim() ? undefined : t.nameRequired}>
            <Input maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          {kind === 'departments' ? (
            <FormField label={t.parent}>
              <FieldSelect
                value={parentId}
                onChange={setParentId}
                emptyLabel={t.noParent}
                options={items
                  .filter((i) => i.id !== item?.id && i.status === 'ACTIVE')
                  .map((i) => ({ value: i.id, label: i.name }))}
              />
            </FormField>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button disabled={!name.trim() || mutation.isPending} onClick={() => mutation.mutate()}>
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Справочники подразделений и должностей. Запись — только с employees.configure (сервер проверяет). */
function DirectorySettings({ kind }: { kind: Kind }) {
  const m = useMessages();
  const t = m.emp.settings;
  const { can } = useAuth();
  const canConfigure = can(PERMISSIONS.EMPLOYEES_CONFIGURE);
  const queryClient = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const scope = useOrganizationScope(PERMISSIONS.EMPLOYEES_READ);
  const organizationId = scope.organizationParam;
  const list = useQuery({
    queryKey: ['employees', kind, 'settings', archived, organizationId ?? null],
    queryFn: async (): Promise<Item[]> =>
      kind === 'departments'
        ? await employeesApi.departments(archived ? undefined : 'ACTIVE', organizationId)
        : await employeesApi.positions(archived ? undefined : 'ACTIVE', organizationId),
    enabled: !scope.isLoading,
  });
  const setStatus = useMutation({
    mutationFn: (v: { id: string; status: 'ACTIVE' | 'ARCHIVED' }) =>
      kind === 'departments'
        ? employeesApi.updateDepartment(v.id, { status: v.status })
        : employeesApi.updatePosition(v.id, { status: v.status }),
    onSuccess: () => {
      toast.success(t.saved);
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const title = kind === 'departments' ? t.departmentsTitle : t.positionsTitle;
  const description = kind === 'departments' ? t.departmentsDescription : t.positionsDescription;
  const items = list.data ?? [];
  const nameOf = (id?: string | null) => items.find((i) => i.id === id)?.name;

  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={archived}
            onClick={() => setArchived((v) => !v)}
          >
            {t.showArchived}
          </Button>
          {canConfigure ? (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t.add}
            </Button>
          ) : null}
        </div>
      </header>
      <OrganizationSelect scope={scope} />
      {!canConfigure ? <p className="text-xs text-muted-foreground">{t.readOnly}</p> : null}
      {list.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : list.error ? (
        <ErrorState description={list.error.message} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t.empty} />
      ) : (
        <ul className="divide-y divide-border/60">
          {items.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
            >
              <span className="min-w-0">
                <span className="font-medium">{i.name}</span>
                {kind === 'departments' && i.parentId ? (
                  <span className="block text-xs text-muted-foreground">
                    {t.parent}: {nameOf(i.parentId) ?? '—'}
                  </span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <StatusBadge
                  label={i.status === 'ACTIVE' ? t.active : t.archived}
                  tone={i.status === 'ACTIVE' ? 'success' : 'neutral'}
                />
                {canConfigure ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${t.edit}: ${i.name}`}
                      onClick={() => setEditing(i)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${i.status === 'ACTIVE' ? t.archive : t.restore}: ${i.name}`}
                      disabled={setStatus.isPending}
                      onClick={() =>
                        setStatus.mutate({
                          id: i.id,
                          status: i.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
                        })
                      }
                    >
                      {i.status === 'ACTIVE' ? <Archive aria-hidden /> : <RotateCcw aria-hidden />}
                    </Button>
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <EditDialog
          kind={kind}
          item={editing === 'new' ? null : editing}
          items={items}
          organizationId={organizationId}
          onOpenChange={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

export const DepartmentsSettingsPage = () => <DirectorySettings kind="departments" />;
export const PositionsSettingsPage = () => <DirectorySettings kind="positions" />;
