import { PERMISSIONS, type WorkStatusDefinitionView } from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Pencil, Plus, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { WorkStatusAnalyticsSection } from '@/components/care/WorkStatusAnalyticsSection';
import { WorkStatusChip } from '@/components/care/WorkStatusChip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { workStatusesApi, type WorkStatusInput } from '@/shared/api/care-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const HEX = /^#[0-9a-fA-F]{6}$/;

function Flag({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  );
}

function StatusDialog({
  initial,
  onClose,
}: {
  initial: WorkStatusDefinitionView | null;
  onClose: () => void;
}) {
  const care = useMessages().care;
  const m = care.workStatuses;
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? '#16a34a');
  const [reasonRequired, setReasonRequired] = useState(initial?.reasonRequired ?? false);
  const [commentRequired, setCommentRequired] = useState(initial?.commentRequired ?? false);
  const [countsAsRisk, setCountsAsRisk] = useState(initial?.countsAsRisk ?? false);
  const [sortOrder, setSortOrder] = useState(String(initial?.sortOrder ?? ''));
  const nameError = !name.trim() ? m.nameRequired : null;
  const colorError = !HEX.test(color) ? m.colorInvalid : null;
  const mutation = useMutation({
    mutationFn: () => {
      const body: WorkStatusInput = {
        name: name.trim(),
        color,
        reasonRequired,
        commentRequired,
        countsAsRisk,
        ...(sortOrder !== '' && Number.isInteger(Number(sortOrder))
          ? { sortOrder: Number(sortOrder) }
          : {}),
      };
      return initial ? workStatusesApi.update(initial.id, body) : workStatusesApi.create(body);
    },
    onSuccess: () => {
      toast.success(m.saved);
      void queryClient.invalidateQueries({ queryKey: ['work-statuses'] });
      onClose();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? m.editTitle : m.createTitle}</DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="ws-name">{m.name}</Label>
            <Input
              id="ws-name"
              maxLength={80}
              value={name}
              aria-invalid={Boolean(nameError) && name !== ''}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ws-color-hex">{m.color}</Label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={`${m.color} (палитра)`}
                className="h-9 w-12 shrink-0 cursor-pointer rounded border bg-transparent p-0.5"
                value={HEX.test(color) ? color : '#64748b'}
                onChange={(e) => setColor(e.target.value)}
              />
              <Input
                id="ws-color-hex"
                className="min-w-0 font-mono"
                maxLength={7}
                value={color}
                aria-invalid={Boolean(colorError)}
                aria-describedby="ws-color-hint"
                onChange={(e) => setColor(e.target.value)}
              />
              <WorkStatusChip
                status={{ name: name || '…', color }}
                className="hidden sm:inline-flex"
              />
            </div>
            <p
              id="ws-color-hint"
              className={colorError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
              role={colorError ? 'alert' : undefined}
            >
              {colorError ?? m.colorHint}
            </p>
          </div>
          <div className="space-y-2">
            <Flag
              id="ws-reason"
              label={m.reasonRequired}
              checked={reasonRequired}
              onChange={setReasonRequired}
            />
            <Flag
              id="ws-comment"
              label={m.commentRequired}
              checked={commentRequired}
              onChange={setCommentRequired}
            />
            <Flag
              id="ws-risk"
              label={m.countsAsRisk}
              checked={countsAsRisk}
              onChange={setCountsAsRisk}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ws-sort">{m.sortOrder}</Label>
            <Input
              id="ws-sort"
              type="number"
              min={0}
              max={1000}
              inputMode="numeric"
              className="w-28"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {care.common.cancel}
          </Button>
          <Button
            disabled={Boolean(nameError || colorError) || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {care.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Справочник рабочих статусов (редактирование — client_work.configure) и аналитика (client_work.manage). */
export function WorkStatusesSettingsPage() {
  const m = useMessages().care.workStatuses;
  const { can } = useAuth();
  const canEdit = can(PERMISSIONS.CLIENT_WORK_CONFIGURE);
  const canAnalytics = can(PERMISSIONS.CLIENT_WORK_MANAGE);
  const queryClient = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<WorkStatusDefinitionView | 'new' | null>(null);
  const includeInactive = canEdit && showArchived;
  const list = useQuery<WorkStatusDefinitionView[], ApiError>({
    queryKey: ['work-statuses', includeInactive ? 'all' : 'active'],
    queryFn: () => workStatusesApi.list(includeInactive),
  });
  const toggle = useMutation({
    mutationFn: (d: WorkStatusDefinitionView) =>
      workStatusesApi.update(d.id, { active: !d.active }),
    onSuccess: (d) => {
      toast.success(d.active ? m.restoredOk : m.archivedOk);
      void queryClient.invalidateQueries({ queryKey: ['work-statuses'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <div className="space-y-5">
      <PageHeader
        title={m.title}
        description={m.subtitle}
        actions={
          canEdit ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {m.add}
            </Button>
          ) : null
        }
      />
      {!canEdit ? <p className="text-sm text-muted-foreground">{m.readOnly}</p> : null}
      {canEdit ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id="ws-show-archived"
            checked={showArchived}
            onCheckedChange={(v) => setShowArchived(v === true)}
          />
          <Label htmlFor="ws-show-archived" className="font-normal">
            {m.showArchived}
          </Label>
        </div>
      ) : null}
      {list.isLoading ? <LoadingSkeleton variant="card" /> : null}
      {list.isError ? (
        <ErrorState requestId={list.error.requestId} onRetry={() => void list.refetch()} />
      ) : null}
      {list.data && list.data.length === 0 ? <EmptyState title={m.empty} /> : null}
      {list.data && list.data.length > 0 ? (
        <div className="surface overflow-x-auto">
          <table className="w-full text-sm" data-testid="ws-table">
            <caption className="sr-only">{m.title}</caption>
            <thead className="bg-muted/50 text-left text-xs">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.name}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.flags}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {m.sortOrder}
                </th>
                {canEdit ? (
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {m.actions}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {list.data.map((d) => (
                <tr key={d.id} className="border-t">
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <WorkStatusChip status={d} />
                      {!d.active ? (
                        <span className="text-xs text-muted-foreground">{m.archived}</span>
                      ) : null}
                      {d.legacyCode ? (
                        <span className="text-xs text-muted-foreground">{m.legacy}</span>
                      ) : null}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {[
                      d.reasonRequired ? m.flagReason : null,
                      d.commentRequired ? m.flagComment : null,
                      d.countsAsRisk ? m.flagRisk : null,
                    ]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{d.sortOrder}</td>
                  {canEdit ? (
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`${m.edit}: ${d.name}`}
                          onClick={() => setEditing(d)}
                        >
                          <Pencil aria-hidden />
                          <span className="max-sm:sr-only">{m.edit}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={toggle.isPending}
                          aria-label={`${d.active ? m.archive : m.restore}: ${d.name}`}
                          onClick={() => toggle.mutate(d)}
                        >
                          {d.active ? <Archive aria-hidden /> : <RotateCcw aria-hidden />}
                          <span className="max-sm:sr-only">{d.active ? m.archive : m.restore}</span>
                        </Button>
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {canAnalytics ? <WorkStatusAnalyticsSection definitions={list.data ?? []} /> : null}
      {editing ? (
        <StatusDialog
          initial={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
