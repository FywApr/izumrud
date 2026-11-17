import {
  PARENT_RELATION_TYPES,
  PERMISSIONS,
  type ChildDetail,
  type ChildParentLink,
  type ParentRelationType,
} from '@izumrud/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ParentPicker, type PickedEntity } from '@/components/children-parents/EntityPicker';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { childrenApi } from '@/shared/api/children-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

interface RelationState {
  relationshipType: ParentRelationType;
  isPrimaryContact: boolean;
  isLegalRepresentative: boolean;
}

function RelationFields({
  value,
  onChange,
}: {
  value: RelationState;
  onChange: (value: RelationState) => void;
}) {
  const m = useMessages().cp;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label>{m.create.relationType}</Label>
        <Select
          value={value.relationshipType}
          onValueChange={(v) => onChange({ ...value, relationshipType: v as ParentRelationType })}
        >
          <SelectTrigger className="w-full" aria-label={m.create.relationType}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PARENT_RELATION_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {m.relation[type]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <Checkbox
          checked={value.isPrimaryContact}
          onCheckedChange={(v) => onChange({ ...value, isPrimaryContact: v === true })}
        />
        {m.create.primaryContact}
      </label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <Checkbox
          checked={value.isLegalRepresentative}
          onCheckedChange={(v) => onChange({ ...value, isLegalRepresentative: v === true })}
        />
        {m.create.legalRepresentative}
      </label>
    </div>
  );
}

/** Вкладка «Родители»: связи M:N, основной контакт, законный представитель (ТЗ 2.1.6). */
export function ChildParentsTab({ child }: { child: ChildDetail }) {
  const m = useMessages();
  const p = m.cp.detail.parents;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [linkOpen, setLinkOpen] = useState(false);
  const [picked, setPicked] = useState<PickedEntity | null>(null);
  const [relation, setRelation] = useState<RelationState>({
    relationshipType: 'MOTHER',
    isPrimaryContact: false,
    isLegalRepresentative: true,
  });
  const [editing, setEditing] = useState<ChildParentLink | null>(null);
  const [editState, setEditState] = useState<RelationState | null>(null);
  const canEdit = child.abilities.update && child.status !== 'ARCHIVED';

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['children', child.id] });
    void queryClient.invalidateQueries({ queryKey: ['parents'] });
  };
  const link = useMutation({
    mutationFn: () => childrenApi.linkParent(child.id, picked?.id ?? '', relation),
    onSuccess: () => {
      toast.success(p.linked);
      setLinkOpen(false);
      setPicked(null);
      refresh();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const update = useMutation({
    mutationFn: () =>
      childrenApi.updateRelation(child.id, editing?.relationId ?? '', editState ?? {}),
    onSuccess: () => {
      toast.success(p.updated);
      setEditing(null);
      refresh();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  return (
    <div className="space-y-4">
      {canEdit && can(PERMISSIONS.PARENTS_READ) ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setLinkOpen(true)}>
            <Plus aria-hidden />
            {p.add}
          </Button>
        </div>
      ) : null}

      {child.parents.length === 0 ? (
        <EmptyState icon={Users} title={p.empty} description={p.emptyText} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {child.parents.map((parent) => (
            <li key={parent.relationId} className="space-y-2 rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    to={`/parents/${parent.parentId}`}
                    className="font-medium hover:text-primary hover:underline"
                  >
                    {parent.fullName}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {m.cp.relation[parent.relationshipType]}
                  </p>
                </div>
                {canEdit ? (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={p.editRelation}
                      onClick={() => {
                        setEditing(parent);
                        setEditState({
                          relationshipType: parent.relationshipType,
                          isPrimaryContact: parent.isPrimaryContact,
                          isLegalRepresentative: parent.isLegalRepresentative,
                        });
                      }}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={p.remove}
                          className="text-destructive"
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      }
                      title={p.removeTitle}
                      description={p.removeText}
                      confirmLabel={p.remove}
                      destructive
                      onConfirm={async () => {
                        try {
                          await childrenApi.removeRelation(child.id, parent.relationId);
                          toast.success(p.removed);
                          refresh();
                        } catch (error) {
                          toast.error(toApiError(error).message);
                        }
                      }}
                    />
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {parent.isPrimaryContact ? <StatusBadge tone="success" label={p.primary} /> : null}
                {parent.isLegalRepresentative ? <StatusBadge tone="info" label={p.legal} /> : null}
              </div>
              {parent.contacts ? (
                <dl className="grid gap-1 text-sm">
                  {parent.contacts.phone ? (
                    <dd className="tabular-nums">{parent.contacts.phone}</dd>
                  ) : null}
                  {parent.contacts.whatsappPhone ? (
                    <dd className="tabular-nums">WhatsApp: {parent.contacts.whatsappPhone}</dd>
                  ) : null}
                  {parent.contacts.email ? <dd>{parent.contacts.email}</dd> : null}
                </dl>
              ) : (
                <p className="text-xs text-muted-foreground">{m.cp.parents.contactsHidden}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{p.linkTitle}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <ParentPicker
              value={picked}
              onChange={setPicked}
              excludeIds={child.parents.map((x) => x.parentId)}
            />
            <RelationFields value={relation} onChange={setRelation} />
            {can(PERMISSIONS.PARENTS_CREATE) ? (
              <Button asChild variant="link" className="px-0">
                <Link to={`/parents/new?linkChild=${child.id}`}>{p.createAndLink}</Link>
              </Button>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>
              {m.cp.create.cancel}
            </Button>
            <Button disabled={!picked || link.isPending} onClick={() => link.mutate()}>
              {p.add}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {p.editRelation}: {editing?.fullName}
            </DialogTitle>
          </DialogHeader>
          {editState ? <RelationFields value={editState} onChange={setEditState} /> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {m.cp.create.cancel}
            </Button>
            <Button disabled={update.isPending} onClick={() => update.mutate()}>
              {m.cp.detail.comments.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
