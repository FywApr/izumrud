import { DateField } from '@/components/common/DateField';
import { PERMISSIONS, type LessonView, type TrialBookingInput } from '@izumrud/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { SearchInput } from '@/components/common/SearchInput';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { accessBranchesApi, childrenApi } from '@/shared/api/children-api';
import { catalogApi, tariffsApi } from '@/shared/api/enrollments-api';
import { useAuth } from '@/shared/auth/auth-context';
import { toApiError } from '@/shared/api/errors';
import { scheduleApi, trialsApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { FieldSelect } from './FieldSelect';
import { ConflictList } from './schedule-ui';
import { addDaysIso, ruDate } from './schedule-dates';

function priceLabel(price: string | null, t: { priceFree: string; priceUnset: string }): string {
  if (price === null || price === '') return t.priceUnset;
  return /^0+(\.0+)?$/.test(price) ? t.priceFree : formatMoney(price);
}

/**
 * Запись на пробное (ТЗ 2.1.25). Ребёнок — существующая карточка (поиск по базе, без дублей);
 * если ребёнка нет — карточка создаётся в разделе «Дети». Проверки занятости, вместимости и прав —
 * на сервере.
 */
export function TrialBookDialog({
  open,
  onClose,
  lesson,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  lesson?: LessonView;
  onDone?: () => void;
}) {
  const m = useMessages().sch;
  const t = m.trials;
  const today = todayInAlmaty();
  const [search, setSearch] = useState('');
  const [child, setChild] = useState<{ id: string; fullName: string } | null>(null);
  const [mode, setMode] = useState<'group' | 'separate'>('group');
  const [branchId, setBranchId] = useState(lesson?.branch.id ?? '');
  const [groupId, setGroupId] = useState('');
  const [lessonId, setLessonId] = useState(lesson?.id ?? '');
  const [coachId, setCoachId] = useState('');
  const [hallId, setHallId] = useState('');
  const [date, setDate] = useState(addDaysIso(today, 1));
  const [start, setStart] = useState('17:00');
  const [end, setEnd] = useState('18:00');
  const [comment, setComment] = useState('');
  const [tariffId, setTariffId] = useState('');
  const { can } = useAuth();

  // Тариф пробного (Замечания 30.11.2026, 1.5): один подходящий выбирается сервером по умолчанию;
  // если их несколько — сотрудник выбирает явно. Без права tariffs.read выбор остаётся за сервером.
  const trialTariffs = useQuery({
    queryKey: ['tariffs', 'list', 'TRIAL'],
    queryFn: () => tariffsApi.list({ tab: 'TRIAL' }),
    enabled: open && can(PERMISSIONS.TARIFFS_READ),
  });
  const activeTariffs = (trialTariffs.data ?? []).filter((x) => x.status === 'ACTIVE');
  const pickedTariff =
    activeTariffs.length === 1 ? activeTariffs[0] : activeTariffs.find((x) => x.id === tariffId);
  const tariffChoiceMissing = activeTariffs.length > 1 && !pickedTariff;
  const tariffField: Pick<TrialBookingInput, 'tariffId'> =
    activeTariffs.length > 1 && pickedTariff ? { tariffId: pickedTariff.id } : {};

  const children = useQuery({
    queryKey: ['children', 'search-trial', search],
    queryFn: () => childrenApi.list({ page: 1, pageSize: 8, search }),
    enabled: open && search.trim().length >= 2,
  });
  const branches = useQuery({
    queryKey: ['access-branches', 'trials.manage'],
    queryFn: () => accessBranchesApi.list('trials.manage'),
    enabled: open && !lesson,
  });
  const groups = useQuery({
    queryKey: ['groups', 'by-branch', branchId],
    queryFn: () => catalogApi.groups({ branchId }),
    enabled: open && !lesson && mode === 'group' && Boolean(branchId),
  });
  const lessons = useQuery({
    queryKey: ['schedule', 'trial-lessons', groupId],
    queryFn: () =>
      scheduleApi.lessons({ from: today, to: addDaysIso(today, 27), groupId, status: 'SCHEDULED' }),
    enabled: open && !lesson && mode === 'group' && Boolean(groupId),
  });
  const coaches = useQuery({
    queryKey: ['coaches', branchId],
    queryFn: () => catalogApi.coaches({ branchId }),
    enabled: open && !lesson && mode === 'separate' && Boolean(branchId),
  });
  const halls = useQuery({
    queryKey: ['halls', branchId],
    queryFn: () => catalogApi.halls({ branchId }),
    enabled: open && !lesson && mode === 'separate' && Boolean(branchId),
  });

  const body: TrialBookingInput | null = !child
    ? null
    : lesson || mode === 'group'
      ? lessonId
        ? { childId: child.id, lessonId, comment: comment || null, ...tariffField }
        : null
      : branchId && coachId && hallId
        ? {
            childId: child.id,
            branchId,
            coachId,
            hallId,
            date,
            startTime: start,
            endTime: end,
            comment: comment || null,
            ...tariffField,
          }
        : null;

  const blockedHint = !child
    ? t.blockedChild
    : !body
      ? t.blockedTarget
      : tariffChoiceMissing
        ? t.blockedTariff
        : null;

  const book = useMutation({
    mutationFn: () => trialsApi.book(body!),
    onSuccess: () => {
      toast.success(t.booked);
      onDone?.();
      setChild(null);
      setSearch('');
      onClose();
    },
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t.book}</DialogTitle>
          <DialogDescription>
            {lesson ? `${lesson.title} · ${ruDate(lesson.date)} ${lesson.startTime}` : t.childHint}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>{t.child}</Label>
            {child ? (
              <div className="flex items-center justify-between rounded-md border p-2 text-sm">
                <span className="font-medium">{child.fullName}</span>
                <Button size="sm" variant="ghost" onClick={() => setChild(null)}>
                  ✕
                </Button>
              </div>
            ) : (
              <>
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder={m.create.childSearch}
                  label={m.create.childSearch}
                />
                <ul className="max-h-40 overflow-y-auto" data-testid="trial-child-results">
                  {(children.data?.items ?? []).map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                        onClick={() => setChild({ id: c.id, fullName: c.fullName })}
                      >
                        {c.fullName}
                        <span className="ml-2 text-xs text-muted-foreground">{c.code}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <Link to="/children/new" className="text-xs text-primary underline">
                  {t.createChild}
                </Link>
              </>
            )}
          </div>
          {!lesson ? (
            <>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t.mode}>
                {(['group', 'separate'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={mode === k}
                    onClick={() => setMode(k)}
                    className={cn(
                      'min-h-10 rounded-md border px-2 text-sm',
                      mode === k ? 'border-primary bg-primary/10 font-medium' : 'hover:bg-muted',
                    )}
                  >
                    {k === 'group' ? t.modeGroup : t.modeSeparate}
                  </button>
                ))}
              </div>
              <FieldSelect
                label={m.create.branch}
                placeholder={t.pickBranch}
                value={branchId}
                onChange={(v) => {
                  setBranchId(v);
                  setGroupId('');
                  setLessonId('');
                }}
                options={(branches.data ?? []).map((b) => ({ value: b.id, label: b.name }))}
              />
              {mode === 'group' ? (
                <>
                  <FieldSelect
                    label={m.calendar.group}
                    placeholder={t.pickGroup}
                    value={groupId}
                    onChange={(v) => {
                      setGroupId(v);
                      setLessonId('');
                    }}
                    options={(groups.data ?? []).map((g) => ({ value: g.id, label: g.name }))}
                  />
                  <FieldSelect
                    label={t.lesson}
                    placeholder={t.pickLesson}
                    value={lessonId}
                    onChange={setLessonId}
                    options={(lessons.data?.items ?? [])
                      .filter((x) => x.kind === 'REGULAR' || x.kind === 'ADDITIONAL')
                      .map((x) => ({
                        value: x.id,
                        label: `${ruDate(x.date)} ${x.startTime}–${x.endTime} · ${x.hall.name}`,
                      }))}
                  />
                </>
              ) : (
                <>
                  <FieldSelect
                    label={m.create.coach}
                    placeholder={t.pickCoach}
                    value={coachId}
                    onChange={setCoachId}
                    options={(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName }))}
                  />
                  <FieldSelect
                    label={m.create.hall}
                    placeholder={t.pickHall}
                    value={hallId}
                    onChange={setHallId}
                    options={(halls.data ?? []).map((h) => ({ value: h.id, label: h.name }))}
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="trial-date">{m.lesson.newDate}</Label>
                      <DateField
                        clearable
                        id="trial-date"
                        min={today}
                        value={date}
                        onChange={setDate}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="trial-start">{m.lesson.start}</Label>
                      <Input
                        id="trial-start"
                        type="time"
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="trial-end">{m.lesson.end}</Label>
                      <Input
                        id="trial-end"
                        type="time"
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}
            </>
          ) : null}
          {can(PERMISSIONS.TARIFFS_READ) ? (
            <div className="space-y-1.5" data-testid="trial-tariff">
              {trialTariffs.isError ? (
                <p className="text-sm text-destructive" role="alert">
                  {t.tariffLoadError}
                </p>
              ) : trialTariffs.isSuccess && activeTariffs.length === 0 ? (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900" role="status">
                  {t.tariffNone}
                </p>
              ) : activeTariffs.length > 1 ? (
                <>
                  <FieldSelect
                    label={t.tariff}
                    placeholder={t.tariffSelect}
                    value={tariffId}
                    onChange={setTariffId}
                    options={activeTariffs.map((x) => ({
                      value: x.id,
                      label: `${x.name} · ${priceLabel(x.currentNetworkPrice, t)}`,
                    }))}
                  />
                  {tariffChoiceMissing ? (
                    <p className="text-xs text-muted-foreground">{t.tariffRequired}</p>
                  ) : null}
                </>
              ) : null}
              {pickedTariff ? (
                <p className="text-xs text-muted-foreground" data-testid="trial-price">
                  {pickedTariff.name}
                  {` · ${
                    pickedTariff.currentNetworkPrice === null
                      ? t.priceUnset
                      : t.tariffPrice(priceLabel(pickedTariff.currentNetworkPrice, t))
                  }`}
                  . {t.tariffPriceByScope}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="trial-comment">{m.comment}</Label>
            <Textarea
              id="trial-comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </div>
          <ConflictList error={book.error ? toApiError(book.error) : null} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.cancel}
          </Button>
          {blockedHint ? (
            <p className="mr-auto self-center text-xs text-muted-foreground" role="status">
              {blockedHint}
            </p>
          ) : null}
          <Button
            disabled={!body || tariffChoiceMissing || book.isPending}
            onClick={() => book.mutate()}
            data-testid="trial-submit"
          >
            {t.book}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
