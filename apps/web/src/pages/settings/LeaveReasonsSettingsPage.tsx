import { PERMISSIONS, type LeaveReasonView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArrowDown, ArrowUp, Pencil, Plus, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useOrgScope } from '@/components/care/use-org-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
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
import { toApiError, type ApiError } from '@/shared/api/errors';
import { leaveReasonsApi } from '@/shared/api/lifecycle-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import {
  LEAVE_REASON_NAME_MAX,
  reorderPatches,
  validateReasonName,
} from '@/pages/children/lifecycle/lifecycle-utils';

function NameDialog({
  organizationId,
  initial,
  onClose,
}: {
  organizationId: string;
  initial: LeaveReasonView | null;
  onClose: () => void;
}) {
  const t = useMessages().lc.dictionary;
  const queryClient = useQueryClient();
  const id = useId();
  const [name, setName] = useState(initial?.name ?? '');
  const [touched, setTouched] = useState(false);
  const error = validateReasonName(name);
  const mutation = useMutation({
    mutationFn: () =>
      initial
        ? leaveReasonsApi.update(initial.id, { name: name.trim() })
        : leaveReasonsApi.create({ organizationId, name: name.trim() }),
    onSuccess: () => {
      toast.success(initial ? t.saved : t.created);
      void queryClient.invalidateQueries({ queryKey: ['leave-reasons', organizationId] });
      onClose();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const showError = touched && error !== null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{initial ? t.editTitle : t.createTitle}</DialogTitle>
        </DialogHeader>
        <form
          id={`${id}-form`}
          noValidate
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            setTouched(true);
            if (!error && !mutation.isPending) mutation.mutate();
          }}
        >
          <Label htmlFor={`${id}-name`}>{t.name}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            autoFocus
            maxLength={LEAVE_REASON_NAME_MAX + 1}
            placeholder={t.namePlaceholder}
            aria-invalid={showError}
            aria-describedby={`${id}-error`}
            onChange={(e) => setName(e.target.value)}
          />
          <p
            id={`${id}-error`}
            role={showError ? 'alert' : undefined}
            className={showError ? 'text-xs text-destructive' : 'sr-only'}
          >
            {showError && error ? t[error] : ''}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={mutation.isPending}>
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Справочник «Причины ухода» организации (ТЗ 2.4.1; ADR-059). Изменяет client_work.configure;
 * удаления нет — причина архивируется и остаётся в истории и отчётах.
 */
export function LeaveReasonsSettingsPage() {
  const m = useMessages();
  const t = m.lc.dictionary;
  const { can } = useAuth();
  const canEdit = can(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const scope = useOrgScope(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const orgId = scope.organizationId;
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<LeaveReasonView | 'new' | null>(null);

  const list = useQuery<LeaveReasonView[], ApiError>({
    queryKey: ['leave-reasons', orgId, 'all'],
    queryFn: () => leaveReasonsApi.list(orgId, true),
    enabled: Boolean(orgId),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['leave-reasons', orgId] });

  const toggle = useMutation({
    mutationFn: (r: LeaveReasonView) => leaveReasonsApi.update(r.id, { active: !r.active }),
    onSuccess: (r) => {
      toast.success(r.active ? t.restoredOk : t.archivedOk);
      void invalidate();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const move = useMutation({
    mutationFn: async (patches: { id: string; sortOrder: number }[]) => {
      for (const p of patches) await leaveReasonsApi.update(p.id, { sortOrder: p.sortOrder });
    },
    onSuccess: () => void invalidate(),
    onError: (e) => {
      toast.error(toApiError(e).message);
      void invalidate();
    },
  });

  const rows = list.data ?? [];
  const active = rows.filter((r) => r.active);
  const busy = toggle.isPending || move.isPending;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.subtitle}
        actions={
          canEdit && orgId ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t.add}
            </Button>
          ) : null
        }
      />
      {!canEdit ? <p className="text-sm text-muted-foreground">{t.readOnly}</p> : null}
      {scope.branches.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {scope.branches.isError ? <ErrorState onRetry={() => void scope.branches.refetch()} /> : null}
      {scope.branches.data && scope.organizations.length === 0 ? (
        <EmptyState title={t.noOrganizations} />
      ) : null}
      {scope.organizations.length > 1 ? (
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="lr-org">{t.organization}</Label>
          <Select value={orgId} onValueChange={scope.setOrganizationId}>
            <SelectTrigger id="lr-org" className="w-full">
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
      {list.isLoading ? <LoadingSkeleton variant="table" rows={4} /> : null}
      {list.isError ? (
        <ErrorState
          variant={list.error.status === 403 ? 'forbidden' : 'error'}
          title={t.loadError}
          description={list.error.message}
          requestId={list.error.requestId}
          onRetry={() => void list.refetch()}
        />
      ) : null}
      {list.data && rows.length === 0 ? (
        <EmptyState
          title={t.empty}
          description={t.emptyHint}
          action={
            canEdit ? (
              <Button onClick={() => setEditing('new')}>
                <Plus aria-hidden />
                {t.add}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {rows.length > 0 ? (
        <>
          <div className="surface overflow-x-auto">
            <table className="w-full text-sm" data-testid="leave-reasons-table">
              <caption className="sr-only">{t.title}</caption>
              <thead className="bg-muted/50 text-left text-xs">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.name}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.status}
                  </th>
                  {canEdit ? (
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t.actions}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const pos = active.findIndex((a) => a.id === r.id);
                  return (
                    <tr key={r.id} className="border-t" data-testid="leave-reason-row">
                      <td className="px-3 py-2 font-medium break-words">{r.name}</td>
                      <td className="px-3 py-2">
                        {r.active ? (
                          <Badge variant="secondary">{t.active}</Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground">
                            {t.archived}
                          </Badge>
                        )}
                      </td>
                      {canEdit ? (
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap justify-end gap-1">
                            {r.active ? (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled={busy || pos <= 0}
                                  aria-label={`${t.moveUp}: ${r.name}`}
                                  onClick={() => move.mutate(reorderPatches(active, r.id, -1))}
                                >
                                  <ArrowUp aria-hidden />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled={busy || pos === active.length - 1}
                                  aria-label={`${t.moveDown}: ${r.name}`}
                                  onClick={() => move.mutate(reorderPatches(active, r.id, 1))}
                                >
                                  <ArrowDown aria-hidden />
                                </Button>
                              </>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`${t.rename}: ${r.name}`}
                              onClick={() => setEditing(r)}
                            >
                              <Pencil aria-hidden />
                              <span className="max-sm:sr-only">{t.rename}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy}
                              aria-label={`${r.active ? t.archive : t.restore}: ${r.name}`}
                              onClick={() => toggle.mutate(r)}
                            >
                              {r.active ? <Archive aria-hidden /> : <RotateCcw aria-hidden />}
                              <span className="max-sm:sr-only">
                                {r.active ? t.archive : t.restore}
                              </span>
                            </Button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t.noDelete}</p>
        </>
      ) : null}
      {editing && orgId ? (
        <NameDialog
          organizationId={orgId}
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
