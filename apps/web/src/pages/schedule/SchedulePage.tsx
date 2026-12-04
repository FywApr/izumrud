import {
  LESSON_KIND_LABELS,
  LESSON_KINDS,
  LESSON_STATUS_LABELS,
  LESSON_STATUSES,
  ONE_OFF_LESSON_KINDS,
  PERMISSIONS,
  TRANSFER_REQUEST_STATUS_LABELS,
  type ConflictCheckResult,
  type LessonKind,
  type LessonStatus,
  type LessonView,
  type OneOffLessonKind,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { LessonSheet } from '@/components/schedule/LessonSheet';
import { ConflictList, LessonStatusBadge, Warnings } from '@/components/schedule/schedule-ui';
import { addDaysIso, ruDate, shortDate, weekStart } from '@/components/schedule/schedule-dates';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { accessBranchesApi, childrenApi } from '@/shared/api/children-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { scheduleApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

const ALL = '__all__';
type Mode = 'day' | 'week' | 'list';

const KIND_COLORS: Record<LessonKind, string> = {
  REGULAR: 'border-l-emerald-500',
  TRIAL: 'border-l-violet-500',
  INDIVIDUAL: 'border-l-sky-500',
  ADDITIONAL: 'border-l-amber-500',
  PROGRAM_STAGING: 'border-l-pink-500',
};

function LessonCard({ lesson, onOpen }: { lesson: LessonView; onOpen: () => void }) {
  const m = useMessages().sch;
  const inactive = lesson.status !== 'SCHEDULED';
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="lesson-card"
      className={cn(
        'w-full rounded-md border border-l-4 bg-card p-2 text-left text-xs shadow-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        KIND_COLORS[lesson.kind],
        inactive && 'opacity-70',
      )}
    >
      <span className="flex items-center justify-between gap-1 font-semibold tabular-nums">
        {lesson.startTime}–{lesson.endTime}
        {lesson.pendingTransfer ? <span title="Заявка на перенос">⇄</span> : null}
      </span>
      <span className={cn('block break-words font-medium', inactive && 'line-through')}>
        {lesson.title}
      </span>
      <span className="block break-words text-muted-foreground">
        {lesson.hall.name} · {lesson.coach.fullName}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-1">
        <LessonStatusBadge status={lesson.displayStatus} />
        {lesson.attendance ? (
          <span className="text-[11px] text-muted-foreground">
            {m.calendar.attendance(lesson.attendance.marked, lesson.attendance.expected)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/**
 * Расписание (ТЗ 2.1.20, 2.1.22): единый календарь занятий школы по филиалам, залам и тренерам.
 * Режимы день / неделя / список; карточка занятия открывается поверх календаря.
 */
export function SchedulePage() {
  const m = useMessages().sch;
  const c = m.calendar;
  const { can } = useAuth();
  const today = todayInAlmaty();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? undefined;
  const mode = (get('mode') as Mode | undefined) ?? 'week';
  const anchor = get('date') ?? today;
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const range =
    mode === 'day'
      ? { from: anchor, to: anchor }
      : mode === 'week'
        ? { from: weekStart(anchor), to: addDaysIso(weekStart(anchor), 6) }
        : { from: anchor, to: addDaysIso(anchor, 13) };
  const filters = {
    branchId: get('branchId'),
    hallId: get('hallId'),
    coachId: get('coachId'),
    groupId: get('groupId'),
    kind: get('kind') as LessonKind | undefined,
    status: get('status') as LessonStatus | undefined,
    mine: get('mine') === 'true' ? true : undefined,
  };
  const lessons = useQuery({
    queryKey: ['schedule', 'lessons', range, filters],
    queryFn: () => scheduleApi.lessons({ ...range, ...filters }),
    placeholderData: keepPreviousData,
  });
  const branches = useQuery({
    queryKey: ['access-branches', 'schedule'],
    queryFn: async () => {
      const [full, own] = await Promise.all([
        can(PERMISSIONS.SCHEDULE_READ) ? accessBranchesApi.list('schedule.read') : [],
        can(PERMISSIONS.SCHEDULE_READ_OWN) ? accessBranchesApi.list('schedule.read.own') : [],
      ]);
      const map = new Map([...full, ...own].map((b) => [b.id, b]));
      return [...map.values()];
    },
  });
  const halls = useQuery({
    queryKey: ['halls', filters.branchId],
    queryFn: () => catalogApi.halls({ branchId: filters.branchId }),
    enabled: Boolean(filters.branchId) && can(PERMISSIONS.GROUPS_READ),
  });
  const coaches = useQuery({
    queryKey: ['coaches', filters.branchId],
    queryFn: () => catalogApi.coaches({ branchId: filters.branchId }),
    enabled: can(PERMISSIONS.GROUPS_READ),
  });
  const groups = useQuery({
    queryKey: ['groups', 'by-branch', filters.branchId],
    queryFn: () => catalogApi.groups({ branchId: filters.branchId }),
    enabled: can(PERMISSIONS.GROUPS_READ),
  });
  const [openId, setOpenId] = useState<string | null>(get('lesson') ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => setOpenId((e as CustomEvent<string>).detail);
    window.addEventListener('open-lesson', handler);
    return () => window.removeEventListener('open-lesson', handler);
  }, []);

  const items = lessons.data?.items ?? [];
  const days = useMemo(() => {
    const list: string[] = [];
    for (let d = range.from; d <= range.to; d = addDaysIso(d, 1)) list.push(d);
    return list;
  }, [range.from, range.to]);
  const step = mode === 'day' ? 1 : mode === 'week' ? 7 : 14;
  const canManage = can(PERMISSIONS.SCHEDULE_MANAGE);

  return (
    <div className="space-y-5">
      <PageHeader
        title={c.title}
        description={c.subtitle}
        actions={
          canManage ? (
            <Button onClick={() => setCreateOpen(true)} data-testid="lesson-create">
              <CalendarPlus aria-hidden />
              {c.addLesson}
            </Button>
          ) : null
        }
      />
      <Tabs defaultValue="calendar">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="calendar">{c.title}</TabsTrigger>
          <TabsTrigger value="transfers">{c.transfers}</TabsTrigger>
          <TabsTrigger value="holidays">{c.holidays}</TabsTrigger>
        </TabsList>
        <TabsContent value="calendar" className="space-y-4">
          <section className="surface space-y-3 p-3" aria-label="Фильтры">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Режим">
                {(['day', 'week', 'list'] as const).map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={mode === k ? 'default' : 'ghost'}
                    onClick={() => set({ mode: k })}
                    aria-pressed={mode === k}
                  >
                    {c[k]}
                  </Button>
                ))}
              </div>
              <Button
                size="icon"
                variant="outline"
                aria-label={c.prev}
                onClick={() => set({ date: addDaysIso(anchor, -step) })}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Button size="sm" variant="outline" onClick={() => set({ date: undefined })}>
                {c.today}
              </Button>
              <Button
                size="icon"
                variant="outline"
                aria-label={c.next}
                onClick={() => set({ date: addDaysIso(anchor, step) })}
              >
                <ChevronRight aria-hidden />
              </Button>
              <Input
                type="date"
                aria-label="Дата"
                className="w-auto"
                value={anchor}
                onChange={(e) => set({ date: e.target.value || undefined })}
              />
              <span className="text-sm font-medium" data-testid="schedule-range">
                {ruDate(range.from)}
                {range.to !== range.from ? ` — ${ruDate(range.to)}` : ''}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.branch}
                value={filters.branchId ?? ALL}
                onChange={(v) => set({ branchId: v, hallId: undefined })}
                options={[
                  { value: ALL, label: m.all },
                  ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.hall}
                value={filters.hallId ?? ALL}
                onChange={(v) => set({ hallId: v })}
                options={[
                  { value: ALL, label: m.all },
                  ...(halls.data ?? []).map((h) => ({ value: h.id, label: h.name })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.coach}
                value={filters.coachId ?? ALL}
                onChange={(v) => set({ coachId: v })}
                options={[
                  { value: ALL, label: m.all },
                  ...(coaches.data ?? []).map((x) => ({ value: x.id, label: x.fullName })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.group}
                value={filters.groupId ?? ALL}
                onChange={(v) => set({ groupId: v })}
                options={[
                  { value: ALL, label: m.all },
                  ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.kind}
                value={filters.kind ?? ALL}
                onChange={(v) => set({ kind: v })}
                options={[
                  { value: ALL, label: m.all },
                  ...LESSON_KINDS.map((k) => ({ value: k, label: LESSON_KIND_LABELS[k] })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.status}
                value={filters.status ?? ALL}
                onChange={(v) => set({ status: v })}
                options={[
                  { value: ALL, label: m.all },
                  ...LESSON_STATUSES.map((s) => ({ value: s, label: LESSON_STATUS_LABELS[s] })),
                ]}
              />
              <FilterSelect
                className="w-full lg:w-full lg:max-w-none"
                label={c.mine}
                value={filters.mine ? 'true' : ALL}
                onChange={(v) => set({ mine: v })}
                options={[
                  { value: ALL, label: m.all },
                  { value: 'true', label: c.mine },
                ]}
              />
            </div>
          </section>
          {lessons.data?.generatedUntil && range.to > lessons.data.generatedUntil ? (
            <p className="text-xs text-muted-foreground">
              {c.notGenerated(ruDate(lessons.data.generatedUntil))}
            </p>
          ) : null}
          {lessons.data?.truncated ? <p className="text-xs text-amber-700">{c.truncated}</p> : null}

          {mode === 'list' ? (
            items.length === 0 ? (
              <EmptyState title={c.empty} />
            ) : (
              <ul className="space-y-2" data-testid="lesson-list">
                {days.map((d) => {
                  const dayItems = items.filter((x) => x.date === d);
                  if (!dayItems.length) return null;
                  return (
                    <li key={d} className="space-y-1.5">
                      <h3 className="text-sm font-semibold">{shortDate(d, m.days)}</h3>
                      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {dayItems.map((x) => (
                          <LessonCard key={x.id} lesson={x} onOpen={() => setOpenId(x.id)} />
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )
          ) : (
            <div
              className={cn(
                'grid gap-2',
                mode === 'week'
                  ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7'
                  : 'grid-cols-1',
              )}
              data-testid="schedule-grid"
            >
              {days.map((d) => {
                const dayItems = items.filter((x) => x.date === d);
                return (
                  <section
                    key={d}
                    aria-label={shortDate(d, m.days)}
                    className={cn(
                      'min-w-0 space-y-1.5 rounded-lg bg-muted/40 p-1.5',
                      d === today && 'ring-2 ring-primary/40',
                    )}
                  >
                    <h3 className="px-1 text-xs font-semibold">{shortDate(d, m.days)}</h3>
                    {dayItems.length === 0 ? (
                      <p className="px-1 text-[11px] text-muted-foreground md:py-4">—</p>
                    ) : (
                      dayItems.map((x) => (
                        <LessonCard key={x.id} lesson={x} onOpen={() => setOpenId(x.id)} />
                      ))
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </TabsContent>
        <TabsContent value="transfers">
          <TransfersPanel onOpen={setOpenId} />
        </TabsContent>
        <TabsContent value="holidays">
          <HolidaysPanel />
        </TabsContent>
      </Tabs>
      <LessonSheet
        lessonId={openId}
        onClose={() => {
          setOpenId(null);
          if (params.get('lesson')) set({ lesson: undefined });
        }}
      />
      <OneOffDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        branches={branches.data ?? []}
      />
    </div>
  );
}

function TransfersPanel({ onOpen }: { onOpen: (id: string) => void }) {
  const m = useMessages().sch;
  const list = useQuery({
    queryKey: ['schedule', 'transfers'],
    queryFn: () => scheduleApi.transfers({}),
  });
  if (!list.data?.length) return <EmptyState title="Заявок на перенос нет" />;
  return (
    <ul className="space-y-2" data-testid="transfer-list">
      {list.data.map((r) => (
        <li
          key={r.id}
          className="surface flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
        >
          <div className="min-w-0">
            <p className="font-medium break-words">
              {r.lesson.title}: {ruDate(r.lesson.date)} {r.lesson.startTime} →{' '}
              {ruDate(r.proposedDate)} {r.proposedStartTime}
            </p>
            <p className="text-muted-foreground">
              {r.branch.name} · {r.requestedBy?.fullName ?? '—'} · {r.reason}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge
              label={TRANSFER_REQUEST_STATUS_LABELS[r.status]}
              tone={
                r.status === 'PENDING' ? 'warning' : r.status === 'APPROVED' ? 'success' : 'neutral'
              }
            />
            <Button size="sm" variant="outline" onClick={() => onOpen(r.lessonId)}>
              {m.groups.open}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function HolidaysPanel() {
  const m = useMessages().sch;
  const h = m.holidays;
  const { can } = useAuth();
  const qc = useQueryClient();
  const year = Number(todayInAlmaty().slice(0, 4));
  const list = useQuery({
    queryKey: ['schedule', 'holidays', year],
    queryFn: () => scheduleApi.holidays({ year }),
  });
  const orgs = useQuery({
    queryKey: ['access-branches', 'schedule.manage'],
    queryFn: () => accessBranchesApi.list('schedule.manage'),
    enabled: can(PERMISSIONS.SCHEDULE_MANAGE),
  });
  const orgOptions = [
    ...new Map((orgs.data ?? []).map((b) => [b.organization.id, b.organization])).values(),
  ];
  const [organizationId, setOrganizationId] = useState('');
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () =>
      scheduleApi.addHoliday({ organizationId: organizationId || orgOptions[0]!.id, date, name }),
    onSuccess: (r) => {
      toast.success(h.added(r.lessonsMarked));
      setDate('');
      setName('');
      void qc.invalidateQueries({ queryKey: ['schedule'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => scheduleApi.archiveHoliday(id),
    onSuccess: (r) => {
      toast.success(h.removed(r.restored));
      void qc.invalidateQueries({ queryKey: ['schedule'] });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{h.hint}</p>
      {can(PERMISSIONS.SCHEDULE_MANAGE) && orgOptions.length ? (
        <div className="surface grid gap-2 p-3 sm:grid-cols-4 sm:items-end">
          {orgOptions.length > 1 ? (
            <FieldSelect
              label={h.organization}
              value={organizationId || orgOptions[0]!.id}
              onChange={setOrganizationId}
              options={orgOptions.map((o) => ({ value: o.id, label: o.name }))}
            />
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="holiday-date">{h.date}</Label>
            <Input
              id="holiday-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="holiday-name">{h.name}</Label>
            <Input id="holiday-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <Button disabled={!date || !name.trim() || add.isPending} onClick={() => add.mutate()}>
            {h.add}
          </Button>
        </div>
      ) : null}
      {list.data?.length ? (
        <ul className="space-y-1.5">
          {list.data.map((x) => (
            <li
              key={x.id}
              className="surface flex items-center justify-between gap-2 p-2.5 text-sm"
            >
              <span>
                <span className="font-medium tabular-nums">{ruDate(x.date)}</span> · {x.name}
              </span>
              {can(PERMISSIONS.SCHEDULE_MANAGE) ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${h.remove}: ${x.name}`}
                  onClick={() => remove.mutate(x.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={h.empty} />
      )}
    </div>
  );
}

function OneOffDialog({
  open,
  onClose,
  branches,
}: {
  open: boolean;
  onClose: () => void;
  branches: { id: string; name: string }[];
}) {
  const m = useMessages().sch;
  const cr = m.create;
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [kind, setKind] = useState<OneOffLessonKind>('INDIVIDUAL');
  const [branchId, setBranchId] = useState('');
  const [hallId, setHallId] = useState('');
  const [coachId, setCoachId] = useState('');
  const [groupId, setGroupId] = useState('__none__');
  const [child, setChild] = useState<{ id: string; fullName: string } | null>(null);
  const [search, setSearch] = useState('');
  const [date, setDate] = useState(addDaysIso(today, 1));
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('11:00');
  const [title, setTitle] = useState('');
  const [check, setCheck] = useState<ConflictCheckResult | null>(null);
  const halls = useQuery({
    queryKey: ['halls', branchId],
    queryFn: () => catalogApi.halls({ branchId }),
    enabled: open && Boolean(branchId),
  });
  const coaches = useQuery({
    queryKey: ['coaches', branchId],
    queryFn: () => catalogApi.coaches({ branchId }),
    enabled: open && Boolean(branchId),
  });
  const groups = useQuery({
    queryKey: ['groups', 'by-branch', branchId],
    queryFn: () => catalogApi.groups({ branchId }),
    enabled: open && Boolean(branchId),
  });
  const children = useQuery({
    queryKey: ['children', 'search-lesson', search],
    queryFn: () => childrenApi.list({ page: 1, pageSize: 8, search }),
    enabled: open && search.trim().length >= 2,
  });
  const body = {
    kind,
    branchId,
    hallId,
    coachId,
    groupId: groupId === '__none__' ? null : groupId,
    childId: child?.id ?? null,
    date,
    startTime: start,
    endTime: end,
    title: title || null,
  };
  const ready = Boolean(branchId && hallId && coachId && date && start && end);
  const verify = useMutation({
    mutationFn: () =>
      scheduleApi.conflicts({ hallId, coachId, date, startTime: start, endTime: end }),
    onSuccess: setCheck,
  });
  const save = useMutation({
    mutationFn: () => scheduleApi.create(body),
    onSuccess: () => {
      toast.success(cr.created);
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      onClose();
    },
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{cr.title}</DialogTitle>
          <DialogDescription>{m.calendar.subtitle}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <FieldSelect
            label={cr.kind}
            value={kind}
            onChange={(v) => setKind(v as OneOffLessonKind)}
            options={ONE_OFF_LESSON_KINDS.map((k) => ({ value: k, label: LESSON_KIND_LABELS[k] }))}
          />
          <FieldSelect
            label={cr.branch}
            value={branchId}
            onChange={setBranchId}
            options={branches.map((b) => ({ value: b.id, label: b.name }))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldSelect
              label={cr.hall}
              value={hallId}
              onChange={setHallId}
              options={(halls.data ?? []).map((h) => ({ value: h.id, label: h.name }))}
            />
            <FieldSelect
              label={cr.coach}
              value={coachId}
              onChange={setCoachId}
              options={(coaches.data ?? []).map((x) => ({ value: x.id, label: x.fullName }))}
            />
          </div>
          {kind === 'ADDITIONAL' ? (
            <FieldSelect
              label={cr.group}
              value={groupId}
              onChange={setGroupId}
              options={[
                { value: '__none__', label: cr.noGroup },
                ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
          ) : null}
          <div className="space-y-1.5">
            <Label>{cr.child}</Label>
            {child ? (
              <div className="flex items-center justify-between rounded-md border p-2 text-sm">
                {child.fullName}
                <Button size="sm" variant="ghost" onClick={() => setChild(null)}>
                  ✕
                </Button>
              </div>
            ) : (
              <>
                <Input
                  aria-label={cr.childSearch}
                  placeholder={cr.childSearch}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <ul className="max-h-32 overflow-y-auto">
                  {(children.data?.items ?? []).map((x) => (
                    <li key={x.id}>
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1 text-left text-sm hover:bg-muted"
                        onClick={() => setChild({ id: x.id, fullName: x.fullName })}
                      >
                        {x.fullName}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="oneoff-date">{m.lesson.newDate}</Label>
              <Input
                id="oneoff-date"
                type="date"
                min={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="oneoff-start">{m.lesson.start}</Label>
              <Input
                id="oneoff-start"
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="oneoff-end">{m.lesson.end}</Label>
              <Input
                id="oneoff-end"
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="oneoff-title">{cr.title2}</Label>
            <Input id="oneoff-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {check ? (
            check.conflicts.length ? (
              <ConflictList
                error={
                  {
                    message: m.conflictsTitle,
                    conflicts: check.conflicts.map((x, i) => ({
                      id: String(i),
                      label: `${x.date} ${x.startTime}–${x.endTime} · ${x.hall || ''}`,
                      description: x.reason,
                    })),
                  } as never
                }
              />
            ) : (
              <>
                <p className="text-sm text-emerald-700">{cr.free}</p>
                <Warnings items={check.warnings} />
              </>
            )
          ) : null}
          <ConflictList error={save.error ? toApiError(save.error) : null} />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!ready || verify.isPending}
            onClick={() => verify.mutate()}
          >
            {cr.check}
          </Button>
          <Button
            disabled={!ready || save.isPending}
            onClick={() => save.mutate()}
            data-testid="oneoff-submit"
          >
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
