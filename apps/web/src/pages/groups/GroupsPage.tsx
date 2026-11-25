import {
  DEFAULT_GROUP_CAPACITY,
  PERMISSIONS,
  TRAINING_LEVEL_LABELS,
  TRAINING_LEVELS,
  WEEKDAYS,
  WEEKDAY_SHORT,
  type GroupView,
  type TrainingLevel,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Plus, Trash2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { slotLabel } from '@/components/enrollments/schedule';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi, tariffsApi, type SlotInput } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

type Tab = 'groups' | 'coaches' | 'halls' | 'directions';
const TABS: Tab[] = ['groups', 'coaches', 'halls', 'directions'];

function Field({
  label,
  children,
  htmlFor,
}: {
  label: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    void queryClient.invalidateQueries({ queryKey: ['directions'] });
    void queryClient.invalidateQueries({ queryKey: ['enrollment-options'] });
  };
}

function useManageBranches() {
  return useQuery({
    queryKey: ['access-branches', PERMISSIONS.GROUPS_MANAGE],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.GROUPS_MANAGE),
  });
}

function SimpleSelect({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ---------------------------------------------------------------------------
// Группы
// ---------------------------------------------------------------------------
function GroupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().en;
  const g = m.groups;
  const invalidate = useInvalidate();
  const branches = useManageBranches();
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [directionId, setDirectionId] = useState('');
  const [level, setLevel] = useState<TrainingLevel>('BEGINNER');
  const [additionalLevels, setAdditionalLevels] = useState<TrainingLevel[]>([]);
  const [coachId, setCoachId] = useState('');
  const [hallId, setHallId] = useState('');
  const [capacity, setCapacity] = useState(String(DEFAULT_GROUP_CAPACITY));
  const [competitive, setCompetitive] = useState(false);
  const [slots, setSlots] = useState<SlotInput[]>([
    { dayOfWeek: 1, startTime: '17:00', endTime: '18:00' },
  ]);
  const directions = useQuery({ queryKey: ['directions'], queryFn: () => catalogApi.directions() });
  const coaches = useQuery({
    queryKey: ['catalog', 'coaches', branchId],
    queryFn: () => catalogApi.coaches({ branchId }),
    enabled: Boolean(branchId),
  });
  const halls = useQuery({
    queryKey: ['catalog', 'halls', branchId],
    queryFn: () => catalogApi.halls({ branchId }),
    enabled: Boolean(branchId),
  });
  const mutation = useMutation({
    mutationFn: () =>
      catalogApi.createGroup({
        branchId,
        name: name.trim(),
        directionId,
        level,
        additionalLevels: additionalLevels.filter((l) => l !== level),
        coachId,
        hallId,
        capacity: Number(capacity) || DEFAULT_GROUP_CAPACITY,
        isCompetitive: competitive,
        slots,
      }),
    onSuccess: () => {
      invalidate();
      toast.success(g.saved);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const setSlot = (i: number, patch: Partial<SlotInput>) =>
    setSlots((list) => list.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  const valid = branchId && name.trim() && directionId && coachId && hallId && slots.length > 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{g.addGroup}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={g.branch}>
            <SimpleSelect
              label={g.branch}
              value={branchId}
              onChange={(v) => {
                setBranchId(v);
                setCoachId('');
                setHallId('');
              }}
              items={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
            />
          </Field>
          <Field label={g.name} htmlFor="group-name">
            <Input
              id="group-name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={g.direction}>
            <SimpleSelect
              label={g.direction}
              value={directionId}
              onChange={setDirectionId}
              items={(directions.data ?? []).map((d) => ({ value: d.id, label: d.name }))}
            />
          </Field>
          <Field label={g.level}>
            <SimpleSelect
              label={g.level}
              value={level}
              onChange={(v) => setLevel(v as TrainingLevel)}
              items={TRAINING_LEVELS.map((l) => ({ value: l, label: TRAINING_LEVEL_LABELS[l] }))}
            />
          </Field>
          <Field label={g.coach}>
            <SimpleSelect
              label={g.coach}
              value={coachId}
              onChange={setCoachId}
              items={(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName }))}
            />
          </Field>
          <Field label={g.hall}>
            <SimpleSelect
              label={g.hall}
              value={hallId}
              onChange={setHallId}
              items={(halls.data ?? []).map((h) => ({ value: h.id, label: h.name }))}
            />
          </Field>
          <Field label={g.capacity} htmlFor="group-capacity">
            <Input
              id="group-capacity"
              inputMode="numeric"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Checkbox checked={competitive} onCheckedChange={(v) => setCompetitive(v === true)} />
            {g.competitive}
          </label>
          <fieldset className="space-y-1.5 sm:col-span-2">
            <legend className="text-sm font-medium">{m.v2.additionalLevels}</legend>
            {TRAINING_LEVELS.filter((l) => l !== level).map((l) => (
              <label key={l} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={additionalLevels.includes(l)}
                  onCheckedChange={(c) =>
                    setAdditionalLevels((list) => (c ? [...list, l] : list.filter((x) => x !== l)))
                  }
                />
                {TRAINING_LEVEL_LABELS[l]}
              </label>
            ))}
            <p className="text-xs text-muted-foreground">{m.v2.additionalLevelsHint}</p>
          </fieldset>
        </div>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{g.schedule}</legend>
          {slots.map((slot, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
              <SimpleSelect
                label={g.day}
                value={String(slot.dayOfWeek)}
                onChange={(v) => setSlot(i, { dayOfWeek: Number(v) })}
                items={WEEKDAYS.map((d) => ({ value: String(d), label: WEEKDAY_SHORT[d]! }))}
              />
              <Input
                aria-label={g.start}
                type="time"
                value={slot.startTime}
                onChange={(e) => setSlot(i, { startTime: e.target.value })}
              />
              <Input
                aria-label={g.end}
                type="time"
                value={slot.endTime}
                onChange={(e) => setSlot(i, { endTime: e.target.value })}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={g.removeSlot}
                onClick={() => setSlots((l) => l.filter((_, idx) => idx !== i))}
              >
                <X aria-hidden />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setSlots((l) => [...l, { dayOfWeek: 3, startTime: '17:00', endTime: '18:00' }])
            }
          >
            <Plus aria-hidden />
            {g.addSlot}
          </Button>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GroupCard({ group, canManage }: { group: GroupView; canManage: boolean }) {
  const m = useMessages().en;
  const g = m.groups;
  const invalidate = useInvalidate();
  const [slot, setSlot] = useState<SlotInput>({
    dayOfWeek: 2,
    startTime: '17:00',
    endTime: '18:00',
  });
  const [adding, setAdding] = useState(false);
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const add = useMutation({
    mutationFn: () => catalogApi.addSlot(group.id, slot),
    onSuccess: () => {
      invalidate();
      setAdding(false);
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (slotId: string) => catalogApi.archiveSlot(group.id, slotId),
    onSuccess: invalidate,
    onError,
  });
  const status = useMutation({
    mutationFn: () =>
      catalogApi.updateGroup(group.id, {
        status: group.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
      }),
    onSuccess: invalidate,
    onError,
  });
  // ТЗ 2.1.19: смешанная группа — согласованные дополнительные уровни без второй группы.
  const levels = useMutation({
    mutationFn: (additionalLevels: TrainingLevel[]) =>
      catalogApi.updateGroup(group.id, { additionalLevels }),
    onSuccess: invalidate,
    onError,
  });
  return (
    <li className="surface space-y-3 p-4" data-testid="group-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{group.name}</p>
          <p className="text-sm text-muted-foreground">
            {group.branch.name} · {group.direction.name} · {TRAINING_LEVEL_LABELS[group.level]}
            {group.additionalLevels.length
              ? ` + ${group.additionalLevels.map((l) => TRAINING_LEVEL_LABELS[l]).join(', ')}`
              : ''}
            {group.isCompetitive ? ` · ${g.competitive.toLowerCase()}` : ''}
          </p>
          {canManage && group.status === 'ACTIVE' ? (
            <div className="mt-1 flex flex-wrap gap-3" aria-label={m.v2.additionalLevels}>
              {TRAINING_LEVELS.filter((l) => l !== group.level).map((l) => (
                <label key={l} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Checkbox
                    checked={group.additionalLevels.includes(l)}
                    disabled={levels.isPending}
                    onCheckedChange={(c) =>
                      levels.mutate(
                        c
                          ? [...group.additionalLevels, l]
                          : group.additionalLevels.filter((x) => x !== l),
                      )
                    }
                  />
                  + {TRAINING_LEVEL_LABELS[l]}
                </label>
              ))}
            </div>
          ) : null}
          <p className="text-sm">
            {group.coach.fullName} · {group.hall.name}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge
            label={`${g.occupancy}: ${group.activeServices}/${group.capacity}`}
            tone={group.activeServices >= group.capacity ? 'warning' : 'success'}
          />
          {group.status === 'ARCHIVED' ? <StatusBadge label={m.common.archived} /> : null}
          {canManage ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={status.isPending}
              onClick={() => status.mutate()}
            >
              {group.status === 'ACTIVE' ? g.archive : g.restore}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {group.slots.map((s) => (
          <span
            key={s.id}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-sm tabular-nums"
          >
            {slotLabel(s)}
            {canManage ? (
              <button
                type="button"
                className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                aria-label={`${g.removeSlot}: ${slotLabel(s)}`}
                onClick={() => remove.mutate(s.id)}
              >
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </span>
        ))}
        {canManage && group.status === 'ACTIVE' ? (
          adding ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <SimpleSelect
                label={g.day}
                value={String(slot.dayOfWeek)}
                onChange={(v) => setSlot((s) => ({ ...s, dayOfWeek: Number(v) }))}
                items={WEEKDAYS.map((d) => ({ value: String(d), label: WEEKDAY_SHORT[d]! }))}
              />
              <Input
                className="w-28"
                aria-label={g.start}
                type="time"
                value={slot.startTime}
                onChange={(e) => setSlot((s) => ({ ...s, startTime: e.target.value }))}
              />
              <Input
                className="w-28"
                aria-label={g.end}
                type="time"
                value={slot.endTime}
                onChange={(e) => setSlot((s) => ({ ...s, endTime: e.target.value }))}
              />
              <Button size="sm" disabled={add.isPending} onClick={() => add.mutate()}>
                {m.common.save}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                {m.common.cancel}
              </Button>
            </span>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {g.addSlot}
            </Button>
          )
        ) : null}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Тренеры, залы, направления
// ---------------------------------------------------------------------------
const NO_CATEGORY = '__none__';

function useCoachCategories() {
  return useQuery({
    queryKey: ['coach-categories'],
    queryFn: () => tariffsApi.coachCategories(),
  });
}

/** Категория тренера (ТЗ 2.2.3): смена не меняет цену уже оформленных услуг. */
function CoachCategorySelect({ coachId, value }: { coachId: string; value: string | null }) {
  const m = useMessages().en;
  const invalidate = useInvalidate();
  const categories = useCoachCategories();
  const mutation = useMutation({
    mutationFn: (categoryId: string | null) => catalogApi.updateCoach(coachId, { categoryId }),
    onSuccess: () => {
      invalidate();
      toast.success(m.v2.categorySaved);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <div className="w-48">
      <SimpleSelect
        label={m.v2.coachCategory}
        value={value ?? NO_CATEGORY}
        onChange={(v) => mutation.mutate(v === NO_CATEGORY ? null : v)}
        items={[
          { value: NO_CATEGORY, label: m.v2.noCategory },
          ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
        ]}
      />
    </div>
  );
}
function CoachDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().en;
  const invalidate = useInvalidate();
  const branches = useManageBranches();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [categoryId, setCategoryId] = useState(NO_CATEGORY);
  const categories = useCoachCategories();
  const mutation = useMutation({
    mutationFn: () =>
      catalogApi.createCoach({
        fullName: fullName.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        branchIds,
        categoryId: categoryId === NO_CATEGORY ? null : categoryId,
      }),
    onSuccess: () => {
      invalidate();
      toast.success(m.groups.saved);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.groups.addCoach}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={m.groups.name} htmlFor="coach-name">
            <Input
              id="coach-name"
              maxLength={255}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </Field>
          <Field label={m.groups.phone} htmlFor="coach-phone">
            <Input
              id="coach-phone"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field label={m.v2.coachCategory}>
            <SimpleSelect
              label={m.v2.coachCategory}
              value={categoryId}
              onChange={setCategoryId}
              items={[
                { value: NO_CATEGORY, label: m.v2.noCategory },
                ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </Field>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{m.groups.branches}</legend>
            {(branches.data ?? []).map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={branchIds.includes(b.id)}
                  onCheckedChange={(c) =>
                    setBranchIds((ids) => (c ? [...ids, b.id] : ids.filter((x) => x !== b.id)))
                  }
                />
                {b.name}
              </label>
            ))}
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!fullName.trim() || branchIds.length === 0 || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NameDialog({
  title,
  open,
  onOpenChange,
  withBranch,
  onSubmit,
}: {
  title: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  withBranch?: boolean;
  onSubmit: (body: { name: string; branchId: string }) => Promise<unknown>;
}) {
  const m = useMessages().en;
  const invalidate = useInvalidate();
  const branches = useManageBranches();
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState('');
  const mutation = useMutation({
    mutationFn: () => onSubmit({ name: name.trim(), branchId }),
    onSuccess: () => {
      invalidate();
      toast.success(m.groups.saved);
      onOpenChange(false);
      setName('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {withBranch ? (
            <Field label={m.groups.branch}>
              <SimpleSelect
                label={m.groups.branch}
                value={branchId}
                onChange={setBranchId}
                items={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
              />
            </Field>
          ) : null}
          <Field label={m.groups.name} htmlFor="ref-name">
            <Input
              id="ref-name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            disabled={!name.trim() || (withBranch && !branchId) || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Минимальные справочники «Группы и залы» для зачисления (ТЗ 2.1.18–2.1.20). */
export function GroupsPage() {
  const m = useMessages().en;
  const g = m.groups;
  const { can } = useAuth();
  const canManage = can(PERMISSIONS.GROUPS_MANAGE);
  const [params, setParams] = useSearchParams();
  const tab = (TABS.includes(params.get('tab') as Tab) ? params.get('tab') : 'groups') as Tab;
  const [dialog, setDialog] = useState<Tab | null>(null);
  const groups = useQuery({
    queryKey: ['catalog', 'groups'],
    queryFn: () => catalogApi.groups({ includeArchived: true }),
  });
  const coaches = useQuery({
    queryKey: ['catalog', 'coaches'],
    queryFn: () => catalogApi.coaches({ includeArchived: true }),
  });
  const halls = useQuery({
    queryKey: ['catalog', 'halls'],
    queryFn: () => catalogApi.halls({ includeArchived: true }),
  });
  const directions = useQuery({
    queryKey: ['directions', 'all'],
    queryFn: () => catalogApi.directions(true),
  });
  const invalidate = useInvalidate();
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const toggleCoach = useMutation({
    mutationFn: (c: { id: string; status: string }) =>
      catalogApi.updateCoach(c.id, { status: c.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: invalidate,
    onError,
  });
  const toggleHall = useMutation({
    mutationFn: (h: { id: string; status: string }) =>
      catalogApi.updateHall(h.id, { status: h.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: invalidate,
    onError,
  });
  const toggleDirection = useMutation({
    mutationFn: (d: { id: string; status: string }) =>
      catalogApi.updateDirection(d.id, { status: d.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: invalidate,
    onError,
  });
  const addLabel: Record<Tab, string> = {
    groups: g.addGroup,
    coaches: g.addCoach,
    halls: g.addHall,
    directions: g.addDirection,
  };
  const row = (
    key: string,
    title: ReactNode,
    sub: ReactNode,
    status: string,
    onToggle?: () => void,
    extra?: ReactNode,
  ) => (
    <li
      key={key}
      className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 py-3 first:border-t-0"
    >
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-sm text-muted-foreground">{sub}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {extra}
        {status === 'ARCHIVED' ? <StatusBadge label={m.common.archived} /> : null}
        {canManage && onToggle ? (
          <Button variant="ghost" size="sm" onClick={onToggle}>
            {status === 'ACTIVE' ? g.archive : g.restore}
          </Button>
        ) : null}
      </span>
    </li>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={g.title}
        description={g.subtitle}
        actions={
          canManage ? (
            <Button onClick={() => setDialog(tab)}>
              <Plus aria-hidden />
              {addLabel[tab]}
            </Button>
          ) : null
        }
      />
      <p className="flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        {g.partialNote}
      </p>
      <Tabs
        value={tab}
        onValueChange={(v) => setParams(v === 'groups' ? {} : { tab: v }, { replace: true })}
      >
        <TabsList variant="line" className="border-b border-border/70">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t} className="data-active:text-primary after:!bg-primary">
              {g.tabs[t]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="groups" className="pt-4">
          {groups.isLoading ? (
            <LoadingSkeleton variant="table" />
          ) : (groups.data ?? []).length === 0 ? (
            <EmptyState title={g.empty} />
          ) : (
            <ul className="space-y-3">
              {(groups.data ?? []).map((group) => (
                <GroupCard key={group.id} group={group} canManage={canManage} />
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="coaches" className="pt-4">
          <ul className="surface px-4">
            {(coaches.data ?? []).map((c) =>
              row(
                c.id,
                c.fullName,
                [c.phone, c.branches.map((b) => b.name).join(', '), c.category?.name]
                  .filter(Boolean)
                  .join(' · '),
                c.status,
                () => toggleCoach.mutate(c),
                canManage && c.status === 'ACTIVE' ? (
                  <CoachCategorySelect coachId={c.id} value={c.category?.id ?? null} />
                ) : null,
              ),
            )}
            {coaches.data?.length === 0 ? (
              <li className="py-4 text-sm text-muted-foreground">{g.empty}</li>
            ) : null}
          </ul>
        </TabsContent>
        <TabsContent value="halls" className="pt-4">
          <ul className="surface px-4">
            {(halls.data ?? []).map((h) =>
              row(h.id, h.name, h.branchName, h.status, () => toggleHall.mutate(h)),
            )}
            {halls.data?.length === 0 ? (
              <li className="py-4 text-sm text-muted-foreground">{g.empty}</li>
            ) : null}
          </ul>
        </TabsContent>
        <TabsContent value="directions" className="pt-4">
          <ul className="surface px-4">
            {(directions.data ?? []).map((d) =>
              row(d.id, d.name, '', d.status, () => toggleDirection.mutate(d)),
            )}
            {directions.data?.length === 0 ? (
              <li className="py-4 text-sm text-muted-foreground">{g.empty}</li>
            ) : null}
          </ul>
        </TabsContent>
      </Tabs>

      {dialog === 'groups' ? (
        <GroupDialog open onOpenChange={(o) => !o && setDialog(null)} />
      ) : null}
      {dialog === 'coaches' ? (
        <CoachDialog open onOpenChange={(o) => !o && setDialog(null)} />
      ) : null}
      {dialog === 'halls' ? (
        <NameDialog
          title={g.addHall}
          open
          withBranch
          onOpenChange={(o) => !o && setDialog(null)}
          onSubmit={(body) => catalogApi.createHall(body)}
        />
      ) : null}
      {dialog === 'directions' ? (
        <NameDialog
          title={g.addDirection}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          onSubmit={(body) => catalogApi.createDirection(body.name)}
        />
      ) : null}
    </div>
  );
}
