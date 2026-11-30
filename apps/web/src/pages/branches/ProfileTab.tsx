import {
  AREA_CHANGE_KIND_LABELS,
  BRANCH_PROFILE_SECTIONS,
  BRANCH_PROFILE_STEPS,
  type BranchDetail,
  type BranchProfileData,
  type BranchProfileView,
  type HallProfileView,
  type WeeklySchedule,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  History,
  ImagePlus,
  Pencil,
  Plus,
  Ruler,
  Save,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { scheduleSummary } from '@/components/branches/schedule-summary';
import { WeeklyScheduleEditor } from '@/components/branches/WeeklyScheduleEditor';
import { todayAlmaty } from '@/components/enrollments/schedule';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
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
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { PanelCard } from '@/pages/children/detail/ChildSidePanel';
import { branchesApi } from '@/shared/api/branches-api';
import { toApiError } from '@/shared/api/errors';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime } from '@/shared/lib/format';

const AREA = /^\d{1,7}(\.\d{1,2})?$/;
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

function useProfileUpdate(branchId: string) {
  const queryClient = useQueryClient();
  return (view: BranchProfileView) => {
    queryClient.setQueryData(['branches', branchId, 'profile'], view);
    void queryClient.invalidateQueries({ queryKey: ['branches', branchId] });
  };
}

/** Изменение площади (общей или зала): реальное изменение с даты или исправление ошибки. */
function AreaDialog({
  title,
  current,
  onSubmit,
  onOpenChange,
  pending,
}: {
  title: string;
  current: string | null;
  onSubmit: (v: {
    value: string;
    kind: 'ACTUAL_CHANGE' | 'CORRECTION';
    effectiveFrom: string;
    reason: string;
  }) => void;
  onOpenChange: (o: boolean) => void;
  pending: boolean;
}) {
  const m = useMessages().br.profile;
  const [value, setValue] = useState(current ? String(Number(current)) : '');
  const [kind, setKind] = useState<'ACTUAL_CHANGE' | 'CORRECTION'>('ACTUAL_CHANGE');
  const [effectiveFrom, setEffectiveFrom] = useState(todayAlmaty());
  const [reason, setReason] = useState('');
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{m.totalAreaHint}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label={m.areaValue} htmlFor="area-value" required>
            <Input
              id="area-value"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value.replace(',', '.'))}
            />
          </Field>
          {current ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{m.areaKind}</legend>
              <RadioGroup value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="ACTUAL_CHANGE" />
                  {m.areaKindChange}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <RadioGroupItem value="CORRECTION" />
                  {m.areaKindCorrection}
                </label>
              </RadioGroup>
            </fieldset>
          ) : null}
          <Field label={m.effectiveFrom} htmlFor="area-from" required>
            <Input
              id="area-from"
              type="date"
              max={todayAlmaty()}
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
          </Field>
          <Field label={m.reason} htmlFor="area-reason" required>
            <Textarea
              id="area-reason"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={!AREA.test(value) || !effectiveFrom || !reason.trim() || pending}
            onClick={() => onSubmit({ value, kind, effectiveFrom, reason: reason.trim() })}
          >
            Сохранить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Добавление или изменение зала (существующая сущность «Зал»). */
function HallDialog({
  branchId,
  hall,
  onOpenChange,
}: {
  branchId: string;
  hall: HallProfileView | null;
  onOpenChange: (o: boolean) => void;
}) {
  const m = useMessages().br.profile;
  const update = useProfileUpdate(branchId);
  const [name, setName] = useState(hall?.name ?? '');
  const [area, setArea] = useState('');
  const [purpose, setPurpose] = useState(hall?.purpose ?? '');
  const [usedFrom, setUsedFrom] = useState(todayAlmaty());
  const [comment, setComment] = useState(hall?.comment ?? '');
  // Без явного графика доступные часы зала не считаются (ничего не подставляем).
  const [hasSchedule, setHasSchedule] = useState(Boolean(hall?.availability));
  const [availability, setAvailability] = useState<WeeklySchedule>(hall?.availability ?? []);
  const [endOpen, setEndOpen] = useState(false);
  const [usedTo, setUsedTo] = useState(todayAlmaty());
  const [endReason, setEndReason] = useState('');
  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const save = useMutation({
    mutationFn: () =>
      hall
        ? branchesApi.updateHall(branchId, hall.id, {
            name: name.trim(),
            purpose: purpose.trim() || null,
            comment: comment.trim() || null,
            availability: hasSchedule ? availability : null,
          })
        : branchesApi.addHall(branchId, {
            name: name.trim(),
            areaSqm: area,
            purpose: purpose.trim() || null,
            usedFrom,
            comment: comment.trim() || null,
            availability: hasSchedule ? availability : null,
          }),
    onSuccess: (view) => {
      update(view);
      toast.success(hall ? m.hallSaved : m.hallAdded);
      onOpenChange(false);
    },
    onError,
  });
  const end = useMutation({
    mutationFn: () =>
      branchesApi.updateHall(branchId, hall!.id, {
        endUsage: { usedTo, reason: endReason.trim() },
      }),
    onSuccess: (view) => {
      update(view);
      toast.success(m.hallEnded);
      onOpenChange(false);
    },
    onError,
  });
  const valid = name.trim() && (hall || (AREA.test(area) && usedFrom));
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{hall ? hall.name : m.addHall}</DialogTitle>
          <DialogDescription>{m.hallAvailabilityHint}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={m.hallName} htmlFor="hall-name" required>
            <Input
              id="hall-name"
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={m.hallPurpose} htmlFor="hall-purpose">
            <Input
              id="hall-purpose"
              maxLength={255}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </Field>
          {!hall ? (
            <>
              <Field label={m.hallArea} htmlFor="hall-area" required>
                <Input
                  id="hall-area"
                  inputMode="decimal"
                  value={area}
                  onChange={(e) => setArea(e.target.value.replace(',', '.'))}
                />
              </Field>
              <Field label={m.hallFrom} htmlFor="hall-from" required>
                <Input
                  id="hall-from"
                  type="date"
                  value={usedFrom}
                  onChange={(e) => setUsedFrom(e.target.value)}
                />
              </Field>
            </>
          ) : null}
          <div className="sm:col-span-2">
            <Field label={m.hallComment} htmlFor="hall-comment">
              <Textarea
                id="hall-comment"
                rows={2}
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </Field>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={hasSchedule}
                onChange={(e) => setHasSchedule(e.target.checked)}
              />
              {m.hallAvailability}
            </label>
            {hasSchedule ? (
              <WeeklyScheduleEditor
                label={m.hallAvailability}
                value={availability}
                onChange={setAvailability}
              />
            ) : null}
          </div>
        </div>
        {hall && hall.status === 'ACTIVE' ? (
          <div className="rounded-xl border border-border/70 p-3">
            {endOpen ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={m.hallEndDate} htmlFor="hall-to" required>
                  <Input
                    id="hall-to"
                    type="date"
                    value={usedTo}
                    onChange={(e) => setUsedTo(e.target.value)}
                  />
                </Field>
                <Field label={m.reason} htmlFor="hall-end-reason" required>
                  <Input
                    id="hall-end-reason"
                    value={endReason}
                    onChange={(e) => setEndReason(e.target.value)}
                  />
                </Field>
                <Button
                  variant="destructive"
                  disabled={!endReason.trim() || end.isPending}
                  onClick={() => end.mutate()}
                >
                  {m.hallEnd}
                </Button>
              </div>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setEndOpen(true)}>
                <Trash2 aria-hidden />
                {m.hallEnd}
              </Button>
            )}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={!valid || save.isPending}
            onClick={() => save.mutate()}
            data-testid="hall-submit"
          >
            Сохранить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PhotoThumb({
  branchId,
  photoId,
  caption,
  onRemove,
}: {
  branchId: string;
  photoId: string;
  caption: string | null;
  onRemove?: () => void;
}) {
  const photo = useQuery({
    queryKey: ['branches', branchId, 'photo', photoId],
    queryFn: async () => URL.createObjectURL(await branchesApi.photo(branchId, photoId)),
    staleTime: Infinity,
  });
  return (
    <figure className="relative w-32 overflow-hidden rounded-xl border border-border/70 bg-muted/40">
      {photo.data ? (
        <img
          src={photo.data}
          alt={caption ?? 'Фото филиала'}
          className="h-24 w-full object-cover"
        />
      ) : (
        <div className="h-24" />
      )}
      {caption ? <figcaption className="truncate px-2 py-1 text-xs">{caption}</figcaption> : null}
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          className="absolute top-1 right-1 rounded-md bg-background/90 p-1 text-muted-foreground hover:text-destructive"
          aria-label="Убрать фото"
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </figure>
  );
}

/**
 * Характеристика филиала (ТЗ 2.1.16): мастер «Раздел N из 6», черновик между шагами, проверка
 * обязательных полей. После завершения — корректировки с причиной; площади — с историей.
 */
export function ProfileTab({ branch }: { branch: BranchDetail }) {
  const m = useMessages().br.profile;
  const update = useProfileUpdate(branch.id);
  const profile = useQuery({
    queryKey: ['branches', branch.id, 'profile'],
    queryFn: () => branchesApi.profile(branch.id),
  });
  const history = useQuery({
    queryKey: [
      'branches',
      branch.id,
      'profile-history',
      profile.data?.updatedAt,
      profile.data?.halls.length,
    ],
    queryFn: () => branchesApi.profileHistory(branch.id),
    enabled: profile.isSuccess,
  });
  const [step, setStep] = useState(1);
  const [data, setData] = useState<BranchProfileData>({});
  const [totalArea, setTotalArea] = useState('');
  const [reason, setReason] = useState('');
  const [hallDialog, setHallDialog] = useState<{ hall: HallProfileView | null } | null>(null);
  const [areaDialog, setAreaDialog] = useState<{ hall: HallProfileView | null } | null>(null);
  const loaded = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!profile.data || loaded.current) return;
    loaded.current = true;
    setStep(profile.data.currentStep);
    setData(profile.data.data);
    setTotalArea(profile.data.totalAreaSqm ? String(Number(profile.data.totalAreaSqm)) : '');
  }, [profile.data]);

  const onError = (error: unknown) => toast.error(toApiError(error).message);
  const p = profile.data;
  const completed = p?.status === 'COMPLETED';
  const canManage = p?.abilities.manage ?? false;

  const save = useMutation({
    mutationFn: (nextStep: number) =>
      branchesApi.saveProfile(branch.id, {
        currentStep: nextStep,
        data,
        ...(!completed ? { totalAreaSqm: totalArea.trim() || null } : {}),
        ...(completed && reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (view, nextStep) => {
      update(view);
      setStep(nextStep);
      if (completed) setReason('');
    },
    onError,
  });
  const complete = useMutation({
    mutationFn: async () => {
      await branchesApi.saveProfile(branch.id, {
        currentStep: step,
        data,
        totalAreaSqm: totalArea.trim() || null,
      });
      return branchesApi.completeProfile(branch.id);
    },
    onSuccess: (view) => {
      update(view);
      toast.success(m.completed);
    },
    onError,
  });
  const area = useMutation({
    mutationFn: (v: {
      hall: HallProfileView | null;
      value: string;
      kind: 'ACTUAL_CHANGE' | 'CORRECTION';
      effectiveFrom: string;
      reason: string;
    }) =>
      v.hall
        ? branchesApi.updateHall(branch.id, v.hall.id, {
            area: {
              value: v.value,
              kind: v.kind,
              effectiveFrom: v.effectiveFrom,
              reason: v.reason,
            },
          })
        : branchesApi.changeArea(branch.id, {
            value: v.value,
            kind: v.kind,
            effectiveFrom: v.effectiveFrom,
            reason: v.reason,
          }),
    onSuccess: (view) => {
      update(view);
      setTotalArea(view.totalAreaSqm ? String(Number(view.totalAreaSqm)) : '');
      toast.success(m.areaSaved);
      setAreaDialog(null);
    },
    onError,
  });
  const photo = useMutation({
    mutationFn: (file: File) => branchesApi.uploadPhoto(branch.id, step, file),
    onSuccess: (view) => {
      update(view);
      toast.success(m.photoAdded);
    },
    onError,
  });
  const removePhoto = useMutation({
    mutationFn: (id: string) => branchesApi.archivePhoto(branch.id, id),
    onSuccess: (view) => {
      update(view);
      toast.success(m.photoRemoved);
    },
    onError,
  });

  if (profile.isLoading) return <LoadingSkeleton variant="page" />;
  if (profile.error || !p) return <ErrorState onRetry={() => void profile.refetch()} />;
  const section = BRANCH_PROFILE_SECTIONS[step - 1]!;
  const setField = (key: string, value: string) =>
    setData((d) => ({ ...d, [section.key]: { ...(d[section.key] ?? {}), [key]: value || null } }));
  const editable = canManage && branch.status === 'ACTIVE';
  const dirty = JSON.stringify(data) !== JSON.stringify(p.data);

  return (
    <div className="space-y-4">
      <section
        className="surface space-y-4 p-4 sm:p-5"
        aria-label={m.title}
        data-testid="profile-wizard"
      >
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{m.title}</h2>
            <p className="text-sm text-muted-foreground" data-testid="profile-step">
              {m.step(step, BRANCH_PROFILE_STEPS)} · {section.title}
            </p>
          </div>
          <StatusBadge
            label={completed ? m.statusCompleted : m.statusDraft}
            tone={completed ? 'success' : 'warning'}
          />
        </header>
        <ol className="grid grid-cols-6 gap-1.5" aria-label="Разделы">
          {BRANCH_PROFILE_SECTIONS.map((s) => (
            <li key={s.step}>
              <button
                type="button"
                onClick={() => setStep(s.step)}
                className={cn(
                  'h-1.5 w-full rounded-full',
                  s.step <= step ? 'bg-primary' : 'bg-muted',
                )}
                aria-label={`${m.step(s.step, BRANCH_PROFILE_STEPS)}: ${s.title}`}
                aria-current={s.step === step ? 'step' : undefined}
              />
            </li>
          ))}
        </ol>
        {completed ? (
          <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">
            {m.editNote}
            {p.completedBy && p.completedAt
              ? ` ${m.completedBy(p.completedBy.fullName, formatDateTime(p.completedAt))}.`
              : ''}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{m.requiredNote}</p>
        )}
        {!editable ? <p className="text-sm text-muted-foreground">{m.readOnly}</p> : null}

        <fieldset disabled={!editable} className="space-y-3">
          {section.hasTotalArea ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={m.totalArea} htmlFor="total-area" required>
                {completed ? (
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-semibold tabular-nums" data-testid="total-area">
                      {p.totalAreaSqm ? `${Number(p.totalAreaSqm)} м²` : '—'}
                    </span>
                    {editable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAreaDialog({ hall: null })}
                      >
                        <Ruler aria-hidden />
                        {m.changeArea}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <Input
                    id="total-area"
                    inputMode="decimal"
                    value={totalArea}
                    onChange={(e) => setTotalArea(e.target.value.replace(',', '.'))}
                  />
                )}
                <p className="text-xs text-muted-foreground">{m.totalAreaHint}</p>
              </Field>
              <Field label={m.address}>
                <p className="text-sm">
                  {[branch.city, branch.address].filter(Boolean).join(', ') || '—'}
                </p>
              </Field>
            </div>
          ) : null}

          {section.hasHalls ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 p-3 text-sm">
                <span>
                  {m.hallsSum}: <b className="tabular-nums">{Number(p.hallsAreaSum)} м²</b>
                </span>
                <span>
                  {m.difference}:{' '}
                  <b className="tabular-nums">
                    {p.areaDifference === null ? '—' : `${Number(p.areaDifference)} м²`}
                  </b>
                </span>
              </div>
              {p.halls.length === 0 ? (
                <p className="text-sm text-muted-foreground">{m.noHalls}</p>
              ) : null}
              <ul className="space-y-2">
                {p.halls.map((h) => (
                  <li
                    key={h.id}
                    className="rounded-xl border border-border/70 p-3 text-sm"
                    data-testid="profile-hall"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {h.name}{' '}
                          <StatusBadge
                            label={h.status === 'ACTIVE' ? m.hallInUse : m.hallNotUsed}
                            tone={h.status === 'ACTIVE' ? 'success' : 'neutral'}
                          />
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {[
                            h.areaSqm ? `${Number(h.areaSqm)} м²` : null,
                            h.purpose,
                            h.usedFrom ? `с ${formatDate(h.usedFrom, UTC)}` : null,
                            h.usedTo ? `по ${formatDate(h.usedTo, UTC)}` : null,
                            m.hallGroups(h.activeGroups),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {m.hallAvailability}: {scheduleSummary(h.availability, '—')}
                        </p>
                        {h.status === 'ACTIVE' && !h.areaSqm ? (
                          <p className="text-xs text-destructive">{m.hallArea} *</p>
                        ) : null}
                      </div>
                      {editable && h.status === 'ACTIVE' ? (
                        <span className="flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setAreaDialog({ hall: h })}
                          >
                            <Ruler aria-hidden />
                            {h.areaSqm ? m.changeArea.split(' ')[0] : m.setArea}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setHallDialog({ hall: h })}
                            aria-label={`${m.editHall}: ${h.name}`}
                          >
                            <Pencil aria-hidden />
                          </Button>
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
              {editable ? (
                <Button variant="outline" onClick={() => setHallDialog({ hall: null })}>
                  <Plus aria-hidden />
                  {m.addHall}
                </Button>
              ) : null}
            </div>
          ) : null}

          {section.fields.length ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {section.fields.map((field) => {
                const value = data[section.key]?.[field.key] ?? '';
                const id = `f-${section.key}-${field.key}`;
                return (
                  <div key={field.key} className={field.type === 'textarea' ? 'sm:col-span-2' : ''}>
                    <Field label={field.label} htmlFor={id} required={field.required}>
                      {field.type === 'textarea' ? (
                        <Textarea
                          id={id}
                          rows={3}
                          maxLength={field.maxLength}
                          value={value}
                          onChange={(e) => setField(field.key, e.target.value)}
                        />
                      ) : (
                        <Input
                          id={id}
                          type={field.type === 'date' ? 'date' : 'text'}
                          maxLength={field.maxLength}
                          value={value}
                          onChange={(e) => setField(field.key, e.target.value)}
                        />
                      )}
                    </Field>
                  </div>
                );
              })}
            </div>
          ) : null}

          {section.hasPhotos ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">{m.photos}</p>
              <div className="flex flex-wrap gap-2">
                {p.photos
                  .filter((ph) => ph.section === step)
                  .map((ph) => (
                    <PhotoThumb
                      key={ph.id}
                      branchId={branch.id}
                      photoId={ph.id}
                      caption={ph.caption}
                      onRemove={editable ? () => removePhoto.mutate(ph.id) : undefined}
                    />
                  ))}
              </div>
              {editable ? (
                <>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/jpeg,image/png"
                    className="sr-only"
                    aria-label={m.addPhoto}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) photo.mutate(file);
                      e.target.value = '';
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={photo.isPending}
                    onClick={() => fileInput.current?.click()}
                  >
                    <ImagePlus aria-hidden />
                    {m.addPhoto}
                  </Button>
                  <p className="text-xs text-muted-foreground">{m.photoHint}</p>
                </>
              ) : null}
            </div>
          ) : null}
        </fieldset>

        {completed && editable && dirty ? (
          <Field label={m.reason} htmlFor="profile-reason" required>
            <Textarea
              id="profile-reason"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        ) : null}
        {!completed && p.missingRequired.length > 0 && step === BRANCH_PROFILE_STEPS ? (
          <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800" role="status">
            {m.missing}
            <ul className="mt-1 list-disc pl-5">
              {p.missingRequired.map((x) => (
                <li key={x.label}>
                  <button type="button" className="underline" onClick={() => setStep(x.step)}>
                    {x.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
          <Button
            variant="outline"
            disabled={step === 1 || save.isPending}
            onClick={() => (editable && !completed ? save.mutate(step - 1) : setStep(step - 1))}
          >
            <ChevronLeft aria-hidden />
            {m.back}
          </Button>
          <div className="flex flex-wrap gap-2">
            {editable && !completed ? (
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => save.mutate(step, { onSuccess: () => toast.success(m.draftSaved) })}
                data-testid="profile-save-draft"
              >
                <Save aria-hidden />
                {m.saveDraft}
              </Button>
            ) : null}
            {editable && completed && dirty ? (
              <Button
                disabled={!reason.trim() || save.isPending}
                onClick={() =>
                  save.mutate(step, { onSuccess: () => toast.success(m.changesSaved) })
                }
              >
                <Save aria-hidden />
                {m.saveChanges}
              </Button>
            ) : null}
            {step < BRANCH_PROFILE_STEPS ? (
              <Button
                disabled={save.isPending}
                onClick={() => (editable && !completed ? save.mutate(step + 1) : setStep(step + 1))}
                data-testid="profile-next"
              >
                {m.next}
                <ChevronRight aria-hidden />
              </Button>
            ) : editable && !completed ? (
              <Button
                disabled={complete.isPending}
                onClick={() => complete.mutate()}
                data-testid="profile-complete"
              >
                {m.complete}
              </Button>
            ) : null}
          </div>
        </footer>
      </section>

      <PanelCard icon={History} title={m.history}>
        {(history.data?.areaChanges ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{m.noAreaHistory}</p>
        ) : (
          <ol className="space-y-2 text-sm" data-testid="area-history">
            {(history.data?.areaChanges ?? []).map((a) => (
              <li key={a.id} className="rounded-lg bg-muted/40 px-3 py-2">
                <span className="font-medium">{m.areaFor(a.hall?.name ?? null)}</span>:{' '}
                {a.oldValue ? `${Number(a.oldValue)} → ` : ''}
                {a.newValue ? `${Number(a.newValue)} м²` : '—'} · {AREA_CHANGE_KIND_LABELS[a.kind]}
                <span className="block text-xs text-muted-foreground">
                  {m.effectiveFrom}: {formatDate(a.effectiveFrom, UTC)} · {a.reason ?? '—'} ·{' '}
                  {a.createdBy?.fullName ?? '—'}, {formatDateTime(a.createdAt)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </PanelCard>

      {hallDialog ? (
        <HallDialog
          branchId={branch.id}
          hall={hallDialog.hall}
          onOpenChange={(o) => !o && setHallDialog(null)}
        />
      ) : null}
      {areaDialog ? (
        <AreaDialog
          title={m.areaFor(areaDialog.hall?.name ?? null)}
          current={areaDialog.hall ? areaDialog.hall.areaSqm : p.totalAreaSqm}
          pending={area.isPending}
          onOpenChange={(o) => !o && setAreaDialog(null)}
          onSubmit={(v) => area.mutate({ ...v, hall: areaDialog.hall })}
        />
      ) : null}
    </div>
  );
}
