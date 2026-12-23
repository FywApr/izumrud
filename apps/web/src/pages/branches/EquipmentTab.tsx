import { DateField } from '@/components/common/DateField';
import {
  EQUIPMENT_CONDITION_LABELS,
  EQUIPMENT_CONDITIONS,
  EQUIPMENT_KIND_LABELS,
  EQUIPMENT_KINDS,
  PERMISSIONS,
  type BranchDetail,
  type EquipmentCondition,
  type EquipmentItemView,
  type EquipmentKind,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, History, Package, Plus, Truck } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { todayAlmaty } from '@/components/enrollments/schedule';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { equipmentApi, type EquipmentQuery } from '@/shared/api/branches-api';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';

const ALL = '__all__';
const NONE = '__none__';
const UTC = { timeZone: 'UTC' } as const;

function Field({
  label,
  htmlFor,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>
        {label}
        {required ? (
          <span className="text-destructive" aria-hidden>
            {' '}
            *
          </span>
        ) : null}
      </Label>
      {children}
    </div>
  );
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

function useRefresh(branchId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['equipment'] });
    void queryClient.invalidateQueries({ queryKey: ['branches', branchId, 'movements'] });
  };
}

function CreateDialog({
  branch,
  onOpenChange,
}: {
  branch: BranchDetail;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().br.equipment;
  const refresh = useRefresh(branch.id);
  const [kind, setKind] = useState<EquipmentKind>('BATCH');
  const [categoryId, setCategoryId] = useState('');
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('шт.');
  const [condition, setCondition] = useState<EquipmentCondition>('GOOD');
  const [hallId, setHallId] = useState(NONE);
  const [receivedOn, setReceivedOn] = useState('');
  const [comment, setComment] = useState('');
  const categories = useQuery({
    queryKey: ['equipment', 'categories'],
    queryFn: () => equipmentApi.categories(),
  });
  const halls = useQuery({
    queryKey: ['catalog', 'halls', branch.id],
    queryFn: () => catalogApi.halls({ branchId: branch.id }),
    retry: false,
  });
  const create = useMutation({
    mutationFn: () =>
      equipmentApi.create(branch.id, {
        kind,
        categoryId,
        name: name.trim(),
        inventoryNumber: number.trim() || null,
        quantity: kind === 'UNIT' ? 1 : Number(quantity),
        unit: unit.trim() || 'шт.',
        condition,
        hallId: hallId === NONE ? null : hallId,
        receivedOn: receivedOn || null,
        comment: comment.trim() || null,
      }),
    onSuccess: () => {
      refresh();
      toast.success(m.created);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const valid =
    categoryId &&
    name.trim() &&
    (kind === 'BATCH'
      ? Number(quantity) >= 1 && Number.isInteger(Number(quantity))
      : number.trim());
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{m.add}</DialogTitle>
          <DialogDescription>{m.inventoryHint}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={m.kind} required>
            <SimpleSelect
              label={m.kind}
              value={kind}
              onChange={(v) => setKind(v as EquipmentKind)}
              items={EQUIPMENT_KINDS.map((k) => ({ value: k, label: EQUIPMENT_KIND_LABELS[k] }))}
            />
          </Field>
          <Field label={m.category} required>
            <SimpleSelect
              label={m.category}
              value={categoryId}
              onChange={setCategoryId}
              items={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            />
            {categories.data?.length === 0 ? (
              <p className="text-xs text-amber-700">{m.noCategories}</p>
            ) : null}
          </Field>
          <Field label={m.name} htmlFor="eq-name" required>
            <Input
              id="eq-name"
              maxLength={255}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={m.inventoryNumber} htmlFor="eq-number" required={kind === 'UNIT'}>
            <Input
              id="eq-number"
              maxLength={64}
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </Field>
          {kind === 'BATCH' ? (
            <>
              <Field label={m.quantity} htmlFor="eq-qty" required>
                <Input
                  id="eq-qty"
                  inputMode="numeric"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              <Field label={m.unit} htmlFor="eq-unit">
                <Input
                  id="eq-unit"
                  maxLength={20}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                />
              </Field>
            </>
          ) : null}
          <Field label={m.condition} required>
            <SimpleSelect
              label={m.condition}
              value={condition}
              onChange={(v) => setCondition(v as EquipmentCondition)}
              items={EQUIPMENT_CONDITIONS.map((c) => ({
                value: c,
                label: EQUIPMENT_CONDITION_LABELS[c],
              }))}
            />
          </Field>
          <Field label={m.hall}>
            <SimpleSelect
              label={m.hall}
              value={hallId}
              onChange={setHallId}
              items={[
                { value: NONE, label: m.noHall },
                ...(halls.data ?? [])
                  .filter((h) => h.status === 'ACTIVE')
                  .map((h) => ({ value: h.id, label: h.name })),
              ]}
            />
          </Field>
          <Field label={m.receivedOn} htmlFor="eq-received">
            <DateField
              invalidValue="raw"
              clearable
              id="eq-received"
              max={todayAlmaty()}
              value={receivedOn}
              onChange={setReceivedOn}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label={m.comment} htmlFor="eq-comment">
              <Textarea
                id="eq-comment"
                rows={2}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={!valid || create.isPending}
            onClick={() => create.mutate()}
            data-testid="equipment-submit"
          >
            Сохранить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Перемещение: ключ операции создаётся при открытии формы — повторная отправка не дублирует. */
function MoveDialog({
  branch,
  item,
  onOpenChange,
}: {
  branch: BranchDetail;
  item: EquipmentItemView;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().br.equipment;
  const refresh = useRefresh(branch.id);
  const [requestKey] = useState(() => crypto.randomUUID());
  const [toBranchId, setToBranchId] = useState('');
  const [toHallId, setToHallId] = useState(NONE);
  const [quantity, setQuantity] = useState(item.kind === 'UNIT' ? '1' : '');
  const [movedOn, setMovedOn] = useState(todayAlmaty());
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const targets = useQuery({
    queryKey: ['access-branches', PERMISSIONS.EQUIPMENT_MOVE],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.EQUIPMENT_MOVE),
  });
  const halls = useQuery({
    queryKey: ['catalog', 'halls', toBranchId],
    queryFn: () => catalogApi.halls({ branchId: toBranchId }),
    enabled: Boolean(toBranchId),
    retry: false,
  });
  const move = useMutation({
    mutationFn: () =>
      equipmentApi.move(item.id, {
        toBranchId,
        toHallId: toHallId === NONE ? null : toHallId,
        quantity: Number(quantity),
        movedOn,
        reason: reason.trim(),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        requestKey,
      }),
    onSuccess: () => {
      refresh();
      toast.success(m.moved);
      onOpenChange(false);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const q = Number(quantity);
  const valid =
    toBranchId && Number.isInteger(q) && q >= 1 && q <= item.quantity && reason.trim() && movedOn;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.moveTitle}</DialogTitle>
          <DialogDescription>
            {item.name}
            {item.inventoryNumber ? ` · ${item.inventoryNumber}` : ''} · {m.from}:{' '}
            {item.branch.name}
            {item.hall ? `, ${item.hall.name}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={m.toBranch} required>
            <SimpleSelect
              label={m.toBranch}
              value={toBranchId}
              onChange={(v) => {
                setToBranchId(v);
                setToHallId(NONE);
              }}
              items={(targets.data ?? [])
                .filter((b) => b.organization.id === item.organizationId)
                .map((b) => ({ value: b.id, label: b.name }))}
            />
          </Field>
          <Field label={m.toHall}>
            <SimpleSelect
              label={m.toHall}
              value={toHallId}
              onChange={setToHallId}
              items={[
                { value: NONE, label: m.noHall },
                ...(halls.data ?? [])
                  .filter((h) => h.status === 'ACTIVE')
                  .map((h) => ({ value: h.id, label: h.name })),
              ]}
            />
          </Field>
          <Field label={m.quantity} htmlFor="move-qty" required>
            <Input
              id="move-qty"
              inputMode="numeric"
              disabled={item.kind === 'UNIT'}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ''))}
            />
            <p className="text-xs text-muted-foreground">
              {item.kind === 'UNIT' ? m.unitWhole : m.available(item.quantity, item.unit)}
            </p>
          </Field>
          <Field label={m.movedOn} htmlFor="move-date" required>
            <DateField
              clearable
              id="move-date"
              max={todayAlmaty()}
              value={movedOn}
              onChange={setMovedOn}
            />
          </Field>
          <Field label={m.reason} htmlFor="move-reason" required>
            <Input
              id="move-reason"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Field label={m.comment} htmlFor="move-comment">
            <Textarea
              id="move-comment"
              rows={2}
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={!valid || move.isPending}
            onClick={() => move.mutate()}
            data-testid="move-submit"
          >
            <ArrowRightLeft aria-hidden />
            {m.move}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({
  item,
  onOpenChange,
}: {
  item: EquipmentItemView;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().br.equipment;
  const history = useQuery({
    queryKey: ['equipment', item.id, 'history'],
    queryFn: () => equipmentApi.history(item.id),
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{m.historyTitle}</DialogTitle>
          <DialogDescription>{item.name}</DialogDescription>
        </DialogHeader>
        <h3 className="text-sm font-semibold">{m.movements}</h3>
        {(history.data?.movements ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.noMovements}</p>
        ) : (
          <ol className="space-y-2 text-sm" data-testid="movement-history">
            {(history.data?.movements ?? []).map((mv) => (
              <li key={mv.id} className="rounded-lg bg-muted/40 px-3 py-2">
                <span className="font-medium">
                  {mv.from.branch.name}
                  {mv.from.hall ? `, ${mv.from.hall.name}` : ''} → {mv.to.branch.name}
                  {mv.to.hall ? `, ${mv.to.hall.name}` : ''}
                </span>{' '}
                · {mv.quantity} {mv.unit}
                <span className="block text-xs text-muted-foreground">
                  {formatDate(mv.movedOn, UTC)} · {mv.reason} · {mv.createdBy?.fullName ?? '—'},{' '}
                  {formatDateTime(mv.createdAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
        <h3 className="text-sm font-semibold">{m.events}</h3>
        <ol className="space-y-1 text-xs text-muted-foreground">
          {(history.data?.events ?? []).map((e) => (
            <li key={e.id}>
              {e.action} · {e.actor?.fullName ?? '—'} · {formatDateTime(e.createdAt)}
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

/** Оснащение филиала (ТЗ 2.1.17): реестр, фильтры, поиск, добавление, перемещение, история. */
export function EquipmentTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br.equipment;
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState<EquipmentQuery>({ page: 1, pageSize: 20 });
  const [createOpen, setCreateOpen] = useState(false);
  const [moving, setMoving] = useState<EquipmentItemView | null>(null);
  const [historyOf, setHistoryOf] = useState<EquipmentItemView | null>(null);
  const [categoryName, setCategoryName] = useState('');
  const list = useQuery({
    queryKey: ['equipment', branch.id, query],
    queryFn: () => equipmentApi.list(branch.id, query),
    placeholderData: keepPreviousData,
  });
  const categories = useQuery({
    queryKey: ['equipment', 'categories'],
    queryFn: () => equipmentApi.categories(),
  });
  const movements = useQuery({
    queryKey: ['branches', branch.id, 'movements'],
    queryFn: () => equipmentApi.movements(branch.id),
  });
  const createCategory = useMutation({
    mutationFn: () => equipmentApi.createCategory({ name: categoryName.trim() }),
    onSuccess: () => {
      setCategoryName('');
      void queryClient.invalidateQueries({ queryKey: ['equipment', 'categories'] });
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const set = (patch: Partial<EquipmentQuery>) => setQuery((q) => ({ ...q, page: 1, ...patch }));
  const abilities = list.data?.abilities;

  const columns = useMemo<DataTableColumn<EquipmentItemView>[]>(
    () => [
      {
        id: 'name',
        header: m.name,
        cell: ({ row }) => (
          <div className="min-w-40">
            <span className="font-medium">{row.original.name}</span>
            <span className="block text-[11px] text-muted-foreground">
              {EQUIPMENT_KIND_LABELS[row.original.kind]}
            </span>
          </div>
        ),
      },
      { id: 'category', header: m.category, cell: ({ row }) => row.original.category.name },
      {
        id: 'number',
        header: m.inventoryNumber,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.inventoryNumber ?? '—'}</span>
        ),
      },
      { id: 'hall', header: m.hall, cell: ({ row }) => row.original.hall?.name ?? '—' },
      {
        id: 'quantity',
        header: m.quantity,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.quantity} {row.original.unit}
          </span>
        ),
      },
      {
        id: 'condition',
        header: m.condition,
        cell: ({ row }) => (
          <StatusBadge
            label={EQUIPMENT_CONDITION_LABELS[row.original.condition]}
            tone={
              ['NEEDS_REPAIR', 'UNUSABLE'].includes(row.original.condition) ? 'warning' : 'success'
            }
          />
        ),
      },
      {
        id: 'received',
        header: m.receivedOn,
        cell: ({ row }) =>
          row.original.receivedOn ? formatDate(row.original.receivedOn, UTC) : '—',
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">Действия</span>,
        cell: ({ row }) => (
          <span className="flex gap-1">
            {abilities?.move && row.original.quantity > 0 ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setMoving(row.original)}
                aria-label={`${m.move}: ${row.original.name}`}
              >
                <Truck aria-hidden />
                {m.move}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setHistoryOf(row.original)}
              aria-label={`${m.history}: ${row.original.name}`}
            >
              <History aria-hidden />
            </Button>
          </span>
        ),
      },
    ],
    [m, abilities?.move],
  );

  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={m.title}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Package className="size-4.5 text-primary" aria-hidden />
            {m.title}
          </h2>
          {abilities?.manage && branch.status === 'ACTIVE' ? (
            <Button onClick={() => setCreateOpen(true)} data-testid="equipment-add">
              <Plus aria-hidden />
              {m.add}
            </Button>
          ) : null}
        </div>
        <SearchInput
          value={query.search ?? ''}
          onChange={(v) => set({ search: v || undefined })}
          placeholder={m.search}
          label={m.search}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <FilterSelect
            label={m.category}
            value={query.categoryId ?? ALL}
            onChange={(v) => set({ categoryId: v === ALL ? undefined : v })}
            options={[
              { value: ALL, label: m.all },
              ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          <FilterSelect
            label={m.condition}
            value={query.condition ?? ALL}
            onChange={(v) => set({ condition: v === ALL ? undefined : (v as EquipmentCondition) })}
            options={[
              { value: ALL, label: m.all },
              ...EQUIPMENT_CONDITIONS.map((c) => ({
                value: c,
                label: EQUIPMENT_CONDITION_LABELS[c],
              })),
            ]}
          />
          <FilterSelect
            label={m.kind}
            value={query.kind ?? ALL}
            onChange={(v) => set({ kind: v === ALL ? undefined : (v as EquipmentKind) })}
            options={[
              { value: ALL, label: m.all },
              ...EQUIPMENT_KINDS.map((k) => ({ value: k, label: EQUIPMENT_KIND_LABELS[k] })),
            ]}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={Boolean(query.includeEmpty)}
            onChange={(e) => set({ includeEmpty: e.target.checked || undefined })}
          />
          {m.showEmpty}
        </label>
      </section>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={m.empty}
        caption={m.title}
        footer={
          list.data ? (
            <Pagination
              page={list.data.meta.page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              onPageChange={(p) => setQuery((q) => ({ ...q, page: p }))}
              onPageSizeChange={(s) => setQuery((q) => ({ ...q, pageSize: s, page: 1 }))}
            />
          ) : null
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <PanelCard icon={ArrowRightLeft} title={m.branchMovements}>
          {(movements.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.noMovements}</p>
          ) : (
            <ol className="max-h-72 space-y-2 overflow-y-auto text-sm">
              {(movements.data ?? []).map((mv) => (
                <li key={mv.id} className="rounded-lg bg-muted/40 px-3 py-2">
                  <span className="font-medium">{mv.itemName}</span>: {mv.from.branch.name} →{' '}
                  {mv.to.branch.name} · {mv.quantity} {mv.unit}
                  <span className="block text-xs text-muted-foreground">
                    {formatDate(mv.movedOn, UTC)} · {mv.reason} · {mv.createdBy?.fullName ?? '—'}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </PanelCard>
        <PanelCard icon={Package} title={m.categories}>
          <ul className="flex flex-wrap gap-2">
            {(categories.data ?? []).map((c) => (
              <li key={c.id} className="rounded-lg bg-accent px-2.5 py-1 text-sm">
                {c.name}
              </li>
            ))}
          </ul>
          {categories.data?.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m.noCategories}</p>
          ) : null}
          {can(PERMISSIONS.EQUIPMENT_MANAGE) ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Input
                className="max-w-xs"
                aria-label={m.categoryName}
                placeholder={m.categoryName}
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={!categoryName.trim() || createCategory.isPending}
                onClick={() => createCategory.mutate()}
              >
                <Plus aria-hidden />
                {m.addCategory}
              </Button>
            </div>
          ) : null}
        </PanelCard>
      </div>
      {createOpen ? <CreateDialog branch={branch} onOpenChange={setCreateOpen} /> : null}
      {moving ? (
        <MoveDialog branch={branch} item={moving} onOpenChange={(o) => !o && setMoving(null)} />
      ) : null}
      {historyOf ? (
        <HistoryDialog item={historyOf} onOpenChange={(o) => !o && setHistoryOf(null)} />
      ) : null}
    </div>
  );
}
