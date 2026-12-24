import { DateField } from '@/components/common/DateField';
import {
  MAX_DURATION_MONTHS,
  PERMISSIONS,
  type DiscountInput,
  type ServiceDetail,
  type ServiceListItem,
  type TransferPreviewInput,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Info } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Textarea } from '@/components/ui/textarea';
import { accessBranchesApi } from '@/shared/api/children-api';
import { enrollmentsApi, servicesApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { useDebounced } from '@/shared/lib/use-debounced';
import { ChildTimePicker } from './ChildTimePicker';
import { DiscountFields } from './DiscountFields';
import { SlotPicker } from './SlotPicker';
import { TransferPreviewPanel } from './TransferPreviewPanel';
import {
  EMPTY_CHILD_TIME,
  resolveChildTimes,
  stateFromConditionSlots,
  type ChildTimeState,
} from './child-time';
import { discountComplete, discountServerErrors } from './discount';
import { slotsSummary, todayAlmaty } from './schedule';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** После операции обновляем все представления: карточку услуги, вкладку услуг, ребёнка. */
function useRefresh() {
  const queryClient = useQueryClient();
  return (service?: ServiceDetail) => {
    if (service) queryClient.setQueryData(['services', service.id], service);
    void queryClient.invalidateQueries({ queryKey: ['services'] });
    void queryClient.invalidateQueries({ queryKey: ['child-services'] });
    void queryClient.invalidateQueries({ queryKey: ['children'] });
  };
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warning' }) {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return (
    <p
      className={`flex items-start gap-2 rounded-xl p-3 text-sm ${tone === 'info' ? 'bg-muted/60 text-muted-foreground' : 'bg-amber-50 text-amber-800'}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function useService(serviceId: string, open: boolean) {
  return useQuery({
    queryKey: ['services', serviceId],
    queryFn: () => servicesApi.get(serviceId),
    enabled: open,
  });
}

// ---------------------------------------------------------------------------
// Завершение одной услуги (ТЗ 2.1.8)
// ---------------------------------------------------------------------------
export function EndServiceDialog({
  serviceId,
  open,
  onOpenChange,
}: DialogProps & { serviceId: string }) {
  const m = useMessages().en;
  const refresh = useRefresh();
  const [endDate, setEndDate] = useState(todayAlmaty());
  const [reason, setReason] = useState('');
  const mutation = useMutation({
    mutationFn: () => servicesApi.end(serviceId, { endDate, reason: reason.trim() }),
    onSuccess: (service) => {
      refresh(service);
      toast.success(m.endDialog.success);
      onOpenChange(false);
      setReason('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.endDialog.title}</DialogTitle>
          <DialogDescription>{m.endDialog.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={m.endDialog.endDate} htmlFor="end-date">
            <DateField clearable id="end-date" value={endDate} onChange={setEndDate} />
          </Field>
          <Field label={m.common.reason} htmlFor="end-reason">
            <Textarea
              id="end-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!endDate || !reason.trim() || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {m.endDialog.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Полное отчисление (ТЗ 2.1.8, 2.1.9)
// ---------------------------------------------------------------------------
export function ExpelDialog({
  childId,
  activeServices = [],
  open,
  onOpenChange,
}: DialogProps & {
  childId: string;
  /** Действующие услуги — будут закрыты (ТЗ 2.1.8). */
  activeServices?: ServiceListItem[];
}) {
  const m = useMessages().en;
  const refresh = useRefresh();
  const [endDate, setEndDate] = useState(todayAlmaty());
  const [reason, setReason] = useState('');
  const navigate = useNavigate();
  const mutation = useMutation({
    mutationFn: () => enrollmentsApi.expel(childId, { endDate, reason: reason.trim() }),
    onSuccess: (result) => {
      refresh(); // в т.ч. ['children', childId, 'generated'] — журнал документов
      // ТЗ 2.1.8: приказ и открепительный лист — автоматически по утверждённым шаблонам.
      const generated = result.expulsion.documents.filter((d) => d.status === 'GENERATED').length;
      toast.success(m.expelDialog.success, {
        description: m.v2.expelledDocs(generated),
        action: {
          label: generated > 0 ? m.v2.openDocuments : m.expelDialog.generate,
          onClick: () =>
            void navigate(
              generated > 0
                ? `/children/${childId}?tab=documents`
                : `/children/${childId}?tab=documents&generate=EXPULSION_ORDER`,
            ),
        },
      });
      onOpenChange(false);
      setReason('');
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m.expelDialog.title}</DialogTitle>
          <DialogDescription>{m.expelDialog.description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {activeServices.length > 0 ? (
            <div className="rounded-xl border border-border/70 p-3" data-testid="expel-services">
              <p className="mb-1.5 text-sm font-medium">{m.v2.servicesToClose}</p>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {activeServices.map((s) => (
                  <li key={s.id} className="min-w-0 break-words">
                    {s.tariff.name}
                    {s.group ? ` · ${s.group.name}` : ''} · {s.branch.name}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <Field label={m.expelDialog.endDate} htmlFor="expel-date">
            <DateField clearable id="expel-date" value={endDate} onChange={setEndDate} />
          </Field>
          <Field label={m.common.reason} htmlFor="expel-reason">
            <Textarea
              id="expel-reason"
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Notice>{m.expelDialog.debt}</Notice>
          <Notice>{m.expelDialog.balance}</Notice>
          <Notice tone="warning">{m.expelDialog.documents}</Notice>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {m.common.cancel}
          </Button>
          <Button
            variant="destructive"
            disabled={!endDate || !reason.trim() || mutation.isPending}
            onClick={() => mutation.mutate()}
            data-testid="expel-submit"
          >
            {m.expelDialog.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Изменение условий (ТЗ 2.1.12) — создаёт заявку, дальше проверка и согласование
// ---------------------------------------------------------------------------
export function ChangeConditionsDialog({
  serviceId,
  open,
  onOpenChange,
}: DialogProps & { serviceId: string }) {
  const service = useService(serviceId, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        {service.data ? (
          <ChangeConditionsForm service={service.data} onDone={() => onOpenChange(false)} />
        ) : (
          <DialogHeader>
            <DialogTitle>…</DialogTitle>
          </DialogHeader>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChangeConditionsForm({ service, onDone }: { service: ServiceDetail; onDone: () => void }) {
  const m = useMessages().en;
  const refresh = useRefresh();
  const current = service.conditions.find((c) => c.validTo === null) ?? service.conditions[0]!;
  const [tariffId, setTariffId] = useState(current.tariff.id);
  const [slotIds, setSlotIds] = useState(current.slots.map((s) => s.slotId));
  const [childTime, setChildTime] = useState<ChildTimeState>(() =>
    stateFromConditionSlots(current.slots),
  );
  const [durationMonths, setDurationMonths] = useState(current.durationMonths);
  const [discount, setDiscount] = useState<DiscountInput>({
    type: current.discountType,
    ...(current.discountType !== 'NONE'
      ? { percent: String(Number(current.discountPercent)) }
      : {}),
    ...(current.discountValidUntil ? { validUntil: current.discountValidUntil } : {}),
    ...(current.discountRelative ? { relativeChildId: current.discountRelative.id } : {}),
    ...(current.discountReason ? { reason: current.discountReason } : {}),
  });
  const [effectiveFrom, setEffectiveFrom] = useState(todayAlmaty());
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');

  const options = useQuery({
    queryKey: [
      'enrollment-options',
      service.branch.id,
      'change',
      service.group?.id ?? null,
      [...slotIds].sort(),
    ],
    queryFn: () =>
      enrollmentsApi.options({
        branchId: service.branch.id,
        ...(service.group ? { groupId: service.group.id, slotIds: [...slotIds].sort() } : {}),
      }),
    placeholderData: keepPreviousData,
  });
  const group = options.data?.groups.find((g) => g.id === service.group?.id) ?? null;
  const tariffs = (options.data?.tariffs ?? []).filter((t) => t.category === service.category);
  const tariff = tariffs.find((t) => t.id === tariffId) ?? null;
  const selectedSlots = (group?.slots ?? []).filter((x) => slotIds.includes(x.id));
  const childTimes = resolveChildTimes(
    selectedSlots,
    tariff?.lessonDurationMinutes ?? current.tariffSnapshot.lessonDurationMinutes ?? null,
    childTime,
  );

  const mutation = useMutation({
    mutationFn: () =>
      servicesApi.requestChange(service.id, {
        tariffId,
        slotIds: service.group ? slotIds : [],
        ...(service.group && childTimes.length ? { childTimes } : {}),
        durationMonths,
        discount,
        effectiveFrom,
        reason: reason.trim(),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    onSuccess: (updated) => {
      refresh(updated);
      toast.success(m.changeDialog.success);
      onDone();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const valid =
    tariffId &&
    reason.trim() &&
    effectiveFrom &&
    discountComplete(discount) &&
    (!service.group || slotIds.length > 0);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{m.changeDialog.title}</DialogTitle>
        <DialogDescription>{m.changeDialog.description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {service.branch.name}
          {service.group ? ` · ${service.group.name}` : ''} · {m.changeDialog.groupHint}
        </p>
        <Field label={m.form.tariff}>
          <Select value={tariffId} onValueChange={setTariffId}>
            <SelectTrigger className="w-full" aria-label={m.form.tariff}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {tariffs.map((t) => (
                <SelectItem key={t.id} value={t.id} disabled={!t.compatible}>
                  {t.name}
                  {!t.compatible
                    ? ` — ${t.incompatibilityReason ?? m.form.incompatible.toLowerCase()}`
                    : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {group ? (
          <Field label={m.form.days}>
            <SlotPicker
              label={m.form.days}
              slots={group.slots}
              value={slotIds}
              onChange={setSlotIds}
              required={tariff?.lessonsPerWeek ?? null}
              durationMinutes={tariff?.lessonDurationMinutes ?? null}
            />
          </Field>
        ) : null}
        {group ? (
          <ChildTimePicker
            slots={selectedSlots}
            tariffDuration={tariff?.lessonDurationMinutes ?? null}
            value={childTime}
            onChange={setChildTime}
          />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <DiscountFields
            value={discount}
            onChange={(next) => {
              if (mutation.isError) mutation.reset();
              setDiscount(next);
            }}
            childId={service.childId}
            category={service.category}
            serverErrors={mutation.isError ? discountServerErrors(toApiError(mutation.error)) : {}}
          />
          <div className="space-y-3">
            <Field label={m.form.duration}>
              <Select
                value={String(durationMonths)}
                onValueChange={(v) => setDurationMonths(Number(v))}
              >
                <SelectTrigger className="w-full" aria-label={m.form.duration}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: MAX_DURATION_MONTHS }, (_, i) => i + 1).map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {m.common.months(n)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={m.changeDialog.effectiveFrom} htmlFor="change-from">
              <DateField
                clearable
                id="change-from"
                value={effectiveFrom}
                onChange={setEffectiveFrom}
              />
            </Field>
          </div>
        </div>
        <Field label={m.changeDialog.reason} htmlFor="change-reason">
          <Textarea
            id="change-reason"
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Field label={m.common.comment} htmlFor="change-comment">
          <Textarea
            id="change-comment"
            rows={2}
            maxLength={2000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {m.common.cancel}
        </Button>
        <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
          {m.changeDialog.submit}
        </Button>
      </DialogFooter>
    </>
  );
}

// ---------------------------------------------------------------------------
// Перевод (ТЗ 2.1.13) — применяется сразу
// ---------------------------------------------------------------------------
export function TransferDialog({
  serviceId,
  open,
  onOpenChange,
}: DialogProps & { serviceId: string }) {
  const service = useService(serviceId, open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        {service.data ? (
          <TransferForm service={service.data} onDone={() => onOpenChange(false)} />
        ) : (
          <DialogHeader>
            <DialogTitle>…</DialogTitle>
          </DialogHeader>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TransferForm({ service, onDone }: { service: ServiceDetail; onDone: () => void }) {
  const m = useMessages().en;
  const t = useMessages().mop.transfer;
  const refresh = useRefresh();
  const current = service.conditions.find((c) => c.validTo === null) ?? service.conditions[0]!;
  const [branchId, setBranchId] = useState(service.branch.id);
  const [coachId, setCoachId] = useState('');
  const [groupId, setGroupId] = useState('');
  // ПР3: null — значение по умолчанию с сервера (первый совместимый тариф, все дни группы).
  const [tariffChoice, setTariffChoice] = useState<string | null>(null);
  const [slotChoice, setSlotChoice] = useState<string[] | null>(null);
  const [childTime, setChildTime] = useState<ChildTimeState>(EMPTY_CHILD_TIME);
  // Дата перевода не раньше начала действующих условий: по умолчанию — max(сегодня, начало условий).
  const minTransferDate = current.validFrom.slice(0, 10);
  const [transferDate, setTransferDate] = useState(() => {
    const today = todayAlmaty();
    return today < minTransferDate ? minTransferDate : today;
  });
  const [reason, setReason] = useState('');
  // ТЗ 2.1.13: ключ запроса формы — повторная отправка (двойное нажатие, повтор сети) не создаёт
  // второй перевод; сервер вернёт уже выполненный.
  const [requestKey] = useState(() => crypto.randomUUID());
  const withGroup = service.group !== null;

  const branches = useQuery({
    queryKey: ['access-branches', PERMISSIONS.SERVICES_TRANSFER],
    queryFn: () => accessBranchesApi.list(PERMISSIONS.SERVICES_TRANSFER),
  });
  const options = useQuery({
    queryKey: ['enrollment-options', branchId, 'transfer', coachId, groupId],
    queryFn: () =>
      enrollmentsApi.options({
        branchId,
        ...(coachId ? { coachId } : {}),
        ...(groupId ? { groupId } : {}),
      }),
    enabled: Boolean(branchId),
    placeholderData: keepPreviousData,
  });
  const group = options.data?.groups.find((g) => g.id === groupId) ?? null;

  // ПР4: предпросмотр с задержкой — только чтение; тариф и дни не отправляются, пока не выбраны явно.
  const targetReady = Boolean(branchId && transferDate && (withGroup ? groupId : coachId));
  const previewBody: TransferPreviewInput = {
    branchId,
    ...(withGroup ? { groupId } : { coachId }),
    ...(tariffChoice ? { tariffId: tariffChoice } : {}),
    ...(slotChoice ? { slotIds: slotChoice } : {}),
    transferDate,
  };
  const bodyKey = JSON.stringify(previewBody);
  const debouncedKey = useDebounced(bodyKey, 350);
  const debouncedBody = useMemo(
    () => JSON.parse(debouncedKey) as TransferPreviewInput,
    [debouncedKey],
  );
  const settled = debouncedKey === bodyKey;
  const preview = useQuery({
    queryKey: ['transfer-preview', service.id, debouncedBody],
    queryFn: () => servicesApi.transferPreview(service.id, debouncedBody),
    // Запрос уходит только по устоявшимся значениям формы (без устаревшего тела в момент ввода).
    enabled: targetReady && settled && Boolean(debouncedBody.transferDate),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const defaults = preview.data?.defaults;
  const effectiveTariffId = tariffChoice ?? defaults?.tariffId ?? '';
  const effectiveSlotIds = slotChoice ?? defaults?.slotIds ?? [];
  const tariff = options.data?.tariffs.find((x) => x.id === effectiveTariffId);
  const compatibleTariffs = defaults?.compatibleTariffs ?? [];
  const required =
    compatibleTariffs.find((x) => x.id === effectiveTariffId)?.lessonsPerWeek ?? null;
  const selectedSlots = (group?.slots ?? []).filter((x) => effectiveSlotIds.includes(x.id));
  const childTimes = resolveChildTimes(
    selectedSlots,
    tariff?.lessonDurationMinutes ?? current.tariffSnapshot.lessonDurationMinutes ?? null,
    childTime,
  );
  const daysMismatch = withGroup && required !== null && effectiveSlotIds.length !== required;

  const mutation = useMutation({
    mutationFn: () =>
      servicesApi.transfer(service.id, {
        branchId,
        ...(withGroup ? { groupId } : { coachId }),
        ...(effectiveTariffId ? { tariffId: effectiveTariffId } : {}),
        slotIds: withGroup ? effectiveSlotIds : [],
        ...(withGroup && childTimes.length ? { childTimes } : {}),
        transferDate,
        reason: reason.trim(),
        requestKey,
      }),
    onSuccess: (updated) => {
      refresh(updated);
      toast.success(m.transferDialog.success);
      onDone();
    },
    onError: (error) => toast.error(toApiError(error).message),
  });
  const previewOk =
    targetReady &&
    settled &&
    preview.isSuccess &&
    !preview.isFetching &&
    !preview.isPlaceholderData;
  const valid =
    branchId &&
    transferDate &&
    reason.trim() &&
    (withGroup ? groupId && effectiveSlotIds.length > 0 : coachId) &&
    !daysMismatch &&
    previewOk;
  const blockedHint = !targetReady
    ? null
    : preview.isError
      ? t.blocked
      : daysMismatch
        ? t.daysMismatch.replace('{n}', String(required))
        : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{m.transferDialog.title}</DialogTitle>
        <DialogDescription>{m.transferDialog.description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="rounded-xl bg-muted/50 p-3 text-sm">
          <span className="text-muted-foreground">{m.transferDialog.from}: </span>
          {service.branch.name} · {service.group?.name ?? m.form.groupLess} ·{' '}
          {service.coach?.fullName ?? '—'} · {slotsSummary(current.slots)}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={m.form.branch}>
            <Select
              value={branchId}
              onValueChange={(v) => {
                setBranchId(v);
                setCoachId('');
                setGroupId('');
                setTariffChoice(null);
                setSlotChoice(null);
              }}
            >
              <SelectTrigger className="w-full" aria-label={m.form.branch}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(branches.data ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={m.form.coach}>
            <Select
              value={coachId}
              onValueChange={(v) => {
                setCoachId(v);
                setGroupId('');
                setTariffChoice(null);
                setSlotChoice(null);
                setChildTime(EMPTY_CHILD_TIME);
              }}
            >
              <SelectTrigger className="w-full" aria-label={m.form.coach}>
                <SelectValue placeholder={m.form.selectCoach} />
              </SelectTrigger>
              <SelectContent>
                {(options.data?.coaches ?? []).map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {withGroup ? (
            <Field label={m.form.group}>
              <Select
                value={groupId}
                onValueChange={(v) => {
                  setGroupId(v);
                  setTariffChoice(null);
                  setSlotChoice(null);
                  setChildTime(EMPTY_CHILD_TIME);
                }}
              >
                <SelectTrigger className="w-full" aria-label={m.form.group}>
                  <SelectValue placeholder={m.form.selectGroup} />
                </SelectTrigger>
                <SelectContent>
                  {(options.data?.groups ?? [])
                    .filter((g) => g.id !== service.group?.id)
                    .map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
        </div>
        {targetReady && compatibleTariffs.length > 0 ? (
          <Field label={m.transferDialog.newTariff}>
            <Select
              value={effectiveTariffId}
              onValueChange={(v) => {
                setTariffChoice(v);
                setSlotChoice(null);
                setChildTime(EMPTY_CHILD_TIME);
              }}
            >
              <SelectTrigger className="w-full" aria-label={m.transferDialog.newTariff}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {compatibleTariffs.map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    {x.name}
                    {x.id === current.tariff.id
                      ? ` (${m.transferDialog.keepTariff.toLowerCase()})`
                      : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : null}
        {group && defaults ? (
          <Field label={m.form.days}>
            <SlotPicker
              label={m.form.days}
              slots={group.slots}
              value={effectiveSlotIds}
              onChange={(v) => setSlotChoice(v)}
              required={required}
              durationMinutes={tariff?.lessonDurationMinutes ?? null}
            />
            {defaults.allGroupDaysSelected && slotChoice === null ? (
              <p className="text-xs text-muted-foreground">{t.allDays}</p>
            ) : null}
          </Field>
        ) : null}
        {group && defaults ? (
          <ChildTimePicker
            slots={selectedSlots}
            tariffDuration={tariff?.lessonDurationMinutes ?? null}
            value={childTime}
            onChange={setChildTime}
          />
        ) : null}
        <Field label={m.transferDialog.date} htmlFor="transfer-date">
          <DateField
            clearable
            id="transfer-date"
            min={minTransferDate}
            value={transferDate}
            onChange={setTransferDate}
          />
        </Field>
        <Field label={m.common.reason} htmlFor="transfer-reason">
          <Textarea
            id="transfer-reason"
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {targetReady ? (
          <>
            <TransferPreviewPanel
              preview={preview.data}
              loading={preview.isFetching || !settled}
              error={preview.error}
              onRetry={() => void preview.refetch()}
            />
            {defaults &&
            (tariffChoice === null || slotChoice === null) &&
            (defaults.usedDefaultTariff || defaults.usedDefaultSlots) ? (
              <p className="text-xs text-muted-foreground" data-testid="transfer-defaults-note">
                {t.defaults.replace('{tariff}', defaults.tariffName)}
              </p>
            ) : null}
          </>
        ) : (
          <Notice>{m.detail.split}</Notice>
        )}
        {blockedHint ? (
          <p role="status" className="text-xs text-destructive" data-testid="transfer-blocked">
            {blockedHint}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          {m.common.cancel}
        </Button>
        <Button
          disabled={!valid || mutation.isPending}
          onClick={() => mutation.mutate()}
          data-testid="transfer-submit"
        >
          {m.transferDialog.submit}
        </Button>
      </DialogFooter>
    </>
  );
}
