import {
  MEDICAL_STATUS_LABELS,
  TARIFF_OVERRIDE_LABELS,
  TIMESHEET_STATUS_LABELS,
  TRAINING_LEVEL_LABELS,
  TRAINING_LEVELS,
  type GroupDetail,
  type GroupTariffRow,
  type TrainingLevel,
  type TimesheetCellStatus,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, CalendarDays, Pencil, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { KpiCard } from '@/components/common/KpiCard';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { FieldSelect } from '@/components/schedule/FieldSelect';
import { LessonSheet } from '@/components/schedule/LessonSheet';
import { TrialBookDialog } from '@/components/schedule/TrialBookDialog';
import { ConflictList, LessonStatusBadge, SlotsSummary } from '@/components/schedule/schedule-ui';
import { addDaysIso, clockOf, ruDate, shortDate } from '@/components/schedule/schedule-dates';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Textarea } from '@/components/ui/textarea';
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { attendanceApi, groupsRegistryApi, scheduleApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';

/** Карточка группы (ТЗ 2.1.19): summary и вкладки «Обзор», «Дети», «Расписание», «Посещаемость», «Тарифы», «История». */
export function GroupDetailPage() {
  const { id = '' } = useParams();
  const m = useMessages().sch;
  const g = m.group;
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'overview';
  const card = useQuery({
    queryKey: ['groups', 'card', id],
    queryFn: () => groupsRegistryApi.card(id),
  });
  const [trialOpen, setTrialOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  if (card.isLoading) return <LoadingSkeleton variant="card" />;
  if (card.error || !card.data)
    return <ErrorState title="Группа не найдена" description={card.error?.message} />;
  const d = card.data;
  return (
    <div className="space-y-5">
      <PageHeader
        title={d.name}
        description={`${d.branch.name} · ${d.direction.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {d.abilities.manage ? (
              <Button variant="outline" onClick={() => setEditOpen(true)} data-testid="group-edit">
                <Pencil aria-hidden />
                Изменить
              </Button>
            ) : null}
            {d.abilities.bookTrial ? (
              <Button variant="outline" onClick={() => setTrialOpen(true)}>
                <UserPlus aria-hidden />
                {m.trials.book}
              </Button>
            ) : null}
          </div>
        }
      />
      <section
        className="surface grid gap-x-6 gap-y-2 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3"
        aria-label={g.summary}
        data-testid="group-summary"
      >
        <p>
          <span className="text-muted-foreground">{m.groups.columns.branch}: </span>
          {d.branch.name}
        </p>
        <p>
          <span className="text-muted-foreground">{m.groups.columns.coach}: </span>
          {d.coach.fullName}
        </p>
        <p>
          <span className="text-muted-foreground">{m.groups.columns.hall}: </span>
          <Link to={`/halls/${d.hall.id}`} className="text-primary hover:underline">
            {d.hall.name}
          </Link>
        </p>
        <p>
          <span className="text-muted-foreground">{m.groups.columns.direction}: </span>
          {d.direction.name}
        </p>
        <p>
          <span className="text-muted-foreground">{g.levels}: </span>
          {[d.level, ...d.additionalLevels].map((l) => TRAINING_LEVEL_LABELS[l]).join(' + ')}
        </p>
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge
            label={d.status === 'ACTIVE' ? 'Действует' : 'Архив'}
            tone={d.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
          {d.isCompetitive ? <StatusBadge label={m.groups.competitive} tone="info" /> : null}
        </p>
      </section>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          icon={Baby}
          title={m.groups.columns.children}
          value={d.children}
          hint={g.childrenHint}
        />
        <KpiCard icon={Users} title={g.capacity} value={d.capacity} tone="teal" />
        <KpiCard
          icon={Users}
          title={g.free}
          value={d.freePlaces}
          tone={d.freePlaces === 0 ? 'rose' : 'emerald'}
        />
        <KpiCard
          icon={CalendarDays}
          title={m.groups.columns.attendance}
          value={
            <span className="text-xl">
              {d.attendanceRate === null ? m.noData : `${d.attendanceRate}%`}
            </span>
          }
          hint={m.groups.attendanceHint}
          tone="amber"
        />
      </div>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === 'overview') next.delete('tab');
          else next.set('tab', v);
          setParams(next, { replace: true });
        }}
      >
        <TabsList className="max-w-full overflow-x-auto">
          {(['overview', 'children', 'schedule', 'attendance', 'tariffs', 'history'] as const).map(
            (k) => (
              <TabsTrigger key={k} value={k}>
                {g.tabs[k]}
              </TabsTrigger>
            ),
          )}
        </TabsList>
        <TabsContent value="overview" className="space-y-3">
          <section className="surface space-y-2 p-4">
            <h3 className="text-sm font-semibold">{g.template}</h3>
            <SlotsSummary slots={d.slots} className="text-sm" />
            <p className="text-xs text-muted-foreground">{g.templateHint}</p>
            <p className="text-sm">
              {g.activeServices}: <b>{d.activeServices}</b> · {m.groups.columns.children}:{' '}
              <b>{d.children}</b>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline">
                <Link to={`/schedule?groupId=${d.id}`}>{g.openSchedule}</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to={`/attendance?tab=timesheet&groupId=${d.id}`}>{g.openAttendance}</Link>
              </Button>
            </div>
          </section>
        </TabsContent>
        <TabsContent value="children">
          <ChildrenTab groupId={d.id} />
        </TabsContent>
        <TabsContent value="schedule">
          <ScheduleTab groupId={d.id} slots={d.slots} canManage={d.abilities.manage} />
        </TabsContent>
        <TabsContent value="attendance">
          <AttendanceTab groupId={d.id} />
        </TabsContent>
        <TabsContent value="tariffs">
          <TariffsTab groupId={d.id} canManage={d.abilities.manageTariffs} />
        </TabsContent>
        <TabsContent value="history">
          <HistoryTab groupId={d.id} />
        </TabsContent>
      </Tabs>
      <TrialBookDialog open={trialOpen} onClose={() => setTrialOpen(false)} />
      {editOpen ? <EditGroupDialog group={d} onClose={() => setEditOpen(false)} /> : null}
    </div>
  );
}

/** Редактирование группы (ТЗ 2.1.18–2.1.19): тренер, зал, лимит, смешанные уровни, статус. */
function EditGroupDialog({ group, onClose }: { group: GroupDetail; onClose: () => void }) {
  const m = useMessages().sch;
  const qc = useQueryClient();
  const [name, setName] = useState(group.name);
  const [coachId, setCoachId] = useState(group.coach.id);
  const [hallId, setHallId] = useState(group.hall.id);
  const [capacity, setCapacity] = useState(String(group.capacity));
  const [levels, setLevels] = useState<TrainingLevel[]>(group.additionalLevels);
  const [competitive, setCompetitive] = useState(group.isCompetitive);
  const [archived, setArchived] = useState(group.status === 'ARCHIVED');
  const coaches = useQuery({
    queryKey: ['coaches', group.branch.id],
    queryFn: () => catalogApi.coaches({ branchId: group.branch.id }),
  });
  const halls = useQuery({
    queryKey: ['halls', group.branch.id],
    queryFn: () => catalogApi.halls({ branchId: group.branch.id }),
  });
  const save = useMutation({
    mutationFn: () =>
      catalogApi.updateGroup(group.id, {
        name: name.trim(),
        ...(coachId !== group.coach.id ? { coachId } : {}),
        ...(hallId !== group.hall.id ? { hallId } : {}),
        capacity: Number(capacity),
        additionalLevels: levels,
        isCompetitive: competitive,
        status: archived ? 'ARCHIVED' : 'ACTIVE',
      }),
    onSuccess: () => {
      toast.success('Группа сохранена');
      void qc.invalidateQueries({ queryKey: ['groups'] });
      void qc.invalidateQueries({ queryKey: ['schedule'] });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Изменить группу</DialogTitle>
          <DialogDescription>
            Смена тренера или зала применяется к будущим занятиям; прошлые занятия не меняются.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="g-name">Название</Label>
            <Input id="g-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <FieldSelect
            label={m.groups.coach}
            value={coachId}
            onChange={setCoachId}
            options={(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName }))}
          />
          <FieldSelect
            label="Зал"
            value={hallId}
            onChange={setHallId}
            options={(halls.data ?? []).map((h) => ({ value: h.id, label: h.name }))}
          />
          <div className="space-y-1.5">
            <Label htmlFor="g-cap">{m.group.capacity}</Label>
            <Input
              id="g-cap"
              type="number"
              min={1}
              max={500}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">
              Дополнительные уровни (смешанная группа)
            </legend>
            {TRAINING_LEVELS.filter((l) => l !== group.level).map((l) => (
              <label key={l} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={levels.includes(l)}
                  onCheckedChange={(c) =>
                    setLevels((x) => (c ? [...x, l] : x.filter((y) => y !== l)))
                  }
                />
                + {TRAINING_LEVEL_LABELS[l]}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={competitive} onCheckedChange={(c) => setCompetitive(Boolean(c))} />
            {m.groups.competitive}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={archived} onCheckedChange={(c) => setArchived(Boolean(c))} />В архиве
            (нельзя при действующих услугах)
          </label>
          <ConflictList error={save.error ? toApiError(save.error) : null} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {m.cancel}
          </Button>
          <Button
            disabled={!name.trim() || save.isPending}
            onClick={() => save.mutate()}
            data-testid="group-save"
          >
            {m.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChildrenTab({ groupId }: { groupId: string }) {
  const m = useMessages().sch;
  const g = m.group;
  const rows = useQuery({
    queryKey: ['groups', 'children', groupId],
    queryFn: () => groupsRegistryApi.children(groupId),
  });
  if (!rows.data?.length) return <EmptyState title={g.noChildren} />;
  return (
    <ul className="space-y-2" data-testid="group-children">
      {rows.data.map((r) => (
        <li
          key={r.child.id}
          className="surface flex flex-wrap items-start justify-between gap-2 p-3 text-sm"
        >
          <div className="min-w-0">
            <Link
              to={`/children/${r.child.id}`}
              className="font-medium hover:text-primary hover:underline"
            >
              {r.child.fullName}
            </Link>
            <span className="block text-xs text-muted-foreground">
              {r.child.code} · {g.enrolledOn} {ruDate(r.enrolledOn)}
            </span>
            {r.services.map((s) => (
              <span key={s.id} className="block text-xs">
                {s.tariffName}:{' '}
                {s.days.map((x) => `${m.days[x.dayOfWeek]} ${x.startTime}`).join(', ') || '—'}
              </span>
            ))}
          </div>
          <StatusBadge
            label={MEDICAL_STATUS_LABELS[r.medical.status]}
            tone={
              r.medical.status === 'CLEARED'
                ? 'success'
                : r.medical.status === 'EXPIRING'
                  ? 'warning'
                  : 'danger'
            }
          />
        </li>
      ))}
    </ul>
  );
}

function ScheduleTab({
  groupId,
  slots,
  canManage,
}: {
  groupId: string;
  slots: { id: string; dayOfWeek: number; startMinute: number; endMinute: number }[];
  canManage: boolean;
}) {
  const m = useMessages().sch;
  const g = m.group;
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const [openId, setOpenId] = useState<string | null>(null);
  const [impactSlot, setImpactSlot] = useState<string | null>(null);
  const [day, setDay] = useState('1');
  const [start, setStart] = useState('16:00');
  const [end, setEnd] = useState('17:30');
  const lessons = useQuery({
    queryKey: ['schedule', 'group', groupId],
    queryFn: () =>
      scheduleApi.lessons({ from: addDaysIso(today, -7), to: addDaysIso(today, 27), groupId }),
  });
  const impact = useQuery({
    queryKey: ['groups', 'impact', groupId, impactSlot],
    queryFn: () => groupsRegistryApi.slotImpact(groupId, impactSlot!),
    enabled: impactSlot !== null,
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['groups'] });
    void qc.invalidateQueries({ queryKey: ['schedule'] });
  };
  const add = useMutation({
    mutationFn: () =>
      catalogApi.addSlot(groupId, { dayOfWeek: Number(day), startTime: start, endTime: end }),
    onSuccess: () => {
      toast.success(g.slotAdded);
      invalidate();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const remove = useMutation({
    mutationFn: (slotId: string) => catalogApi.archiveSlot(groupId, slotId),
    onSuccess: () => {
      toast.success(g.slotRemoved);
      setImpactSlot(null);
      invalidate();
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <div className="space-y-4">
      <section className="surface space-y-2 p-4">
        <h3 className="text-sm font-semibold">{g.template}</h3>
        <ul className="space-y-1">
          {slots.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {m.daysFull[s.dayOfWeek]} {clockOf(s.startMinute)}–{clockOf(s.endMinute)}
              </span>
              {canManage ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${g.removeSlot}: ${m.daysFull[s.dayOfWeek]}`}
                  onClick={() => setImpactSlot(s.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {canManage ? (
          <div className="grid gap-2 sm:grid-cols-4 sm:items-end">
            <FieldSelect
              label="День"
              value={day}
              onChange={setDay}
              options={[1, 2, 3, 4, 5, 6, 7].map((d) => ({
                value: String(d),
                label: m.daysFull[d]!,
              }))}
            />
            <div className="space-y-1.5">
              <Label htmlFor="slot-start">{m.lesson.start}</Label>
              <Input
                id="slot-start"
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="slot-end">{m.lesson.end}</Label>
              <Input
                id="slot-end"
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </div>
            <Button variant="outline" disabled={add.isPending} onClick={() => add.mutate()}>
              <Plus aria-hidden />
              {g.addSlot}
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">{g.templateHint}</p>
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{m.hall.lessons}</h3>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="group-lessons">
          {(lessons.data?.items ?? []).map((l) => (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => setOpenId(l.id)}
                className="surface w-full p-3 text-left text-sm hover:bg-muted"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium tabular-nums">
                    {shortDate(l.date, m.days)} {l.startTime}
                  </span>
                  <LessonStatusBadge status={l.displayStatus} />
                </span>
                <span className="block text-xs text-muted-foreground">
                  {l.hall.name}
                  {l.attendance
                    ? ` · ${m.calendar.attendance(l.attendance.marked, l.attendance.expected)}`
                    : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <LessonSheet lessonId={openId} onClose={() => setOpenId(null)} />
      <Dialog open={impactSlot !== null} onOpenChange={(o) => !o && setImpactSlot(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{g.impactTitle}</DialogTitle>
            <DialogDescription>{g.templateHint}</DialogDescription>
          </DialogHeader>
          {impact.data ? (
            impact.data.blocked ? (
              <div className="space-y-1 text-sm" data-testid="slot-impact">
                <p className="text-rose-700">{g.impactBlocked}</p>
                <ul className="list-disc pl-5">
                  {impact.data.services.map((s) => (
                    <li key={s.serviceId}>
                      <Link
                        to={`/services/${s.serviceId}`}
                        className="text-primary hover:underline"
                      >
                        {s.child.fullName}
                      </Link>{' '}
                      · {s.tariffName}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm">{g.impactFree(impact.data.futureLessons)}</p>
            )
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImpactSlot(null)}>
              {m.cancel}
            </Button>
            <Button
              variant="destructive"
              disabled={!impact.data || impact.data.blocked || remove.isPending}
              onClick={() => impactSlot && remove.mutate(impactSlot)}
            >
              {g.removeSlot}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AttendanceTab({ groupId }: { groupId: string }) {
  const m = useMessages().sch;
  const today = todayInAlmaty();
  const sheet = useQuery({
    queryKey: ['attendance', 'timesheet', 'group', groupId],
    queryFn: () =>
      attendanceApi.timesheet({
        from: addDaysIso(today, -29),
        to: today,
        groupId,
        page: 1,
        pageSize: 200,
      }),
  });
  if (!sheet.data) return null;
  const s = sheet.data.summary;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(s) as TimesheetCellStatus[]).map((k) => (
          <StatusBadge key={k} label={`${TIMESHEET_STATUS_LABELS[k]}: ${s[k]}`} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{m.attendance.cancelledNote}</p>
      <Button asChild size="sm" variant="outline">
        <Link to={`/attendance?tab=timesheet&groupId=${groupId}`}>{m.group.openAttendance}</Link>
      </Button>
    </div>
  );
}

function TariffsTab({ groupId, canManage }: { groupId: string; canManage: boolean }) {
  const m = useMessages().sch;
  const g = m.group;
  const qc = useQueryClient();
  const data = useQuery({
    queryKey: ['groups', 'tariffs', groupId],
    queryFn: () => groupsRegistryApi.tariffs(groupId),
  });
  const [dialog, setDialog] = useState<{
    row: GroupTariffRow;
    action: 'ALLOW' | 'EXCLUDE' | 'REVOKE';
  } | null>(null);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () =>
      dialog!.action === 'REVOKE'
        ? groupsRegistryApi.revokeOverride(groupId, dialog!.row.override!.id, reason)
        : groupsRegistryApi.addOverride(groupId, {
            tariffId: dialog!.row.tariff.id,
            mode: dialog!.action,
            reason,
          }),
    onSuccess: (res) => {
      qc.setQueryData(['groups', 'tariffs', groupId], res);
      toast.success(dialog!.action === 'REVOKE' ? g.overrideRevoked : g.overrideSaved);
      setDialog(null);
      setReason('');
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{g.overrideHint}</p>
      <ul className="space-y-2" data-testid="group-tariffs">
        {(data.data?.rows ?? []).map((r) => (
          <li
            key={r.tariff.id}
            className="surface flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
          >
            <div className="min-w-0">
              <p className="font-medium break-words">{r.tariff.name}</p>
              <p className="text-xs text-muted-foreground">
                {r.tariff.level ? TRAINING_LEVEL_LABELS[r.tariff.level] : 'Любой уровень'} ·{' '}
                {r.tariff.lessonsPerWeek ?? '—'} раз/нед · {r.tariff.lessonDurationMinutes ?? '—'}{' '}
                мин
              </p>
              {r.reason ? <p className="text-xs text-rose-700">{r.reason}</p> : null}
              {r.override ? (
                <p className="text-xs">
                  {TARIFF_OVERRIDE_LABELS[r.override.mode]}: {r.override.reason} ·{' '}
                  {r.override.createdBy?.fullName ?? '—'}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge
                label={r.available ? g.tariffAvailable : g.tariffUnavailable}
                tone={r.available ? 'success' : 'neutral'}
              />
              {canManage ? (
                r.override ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDialog({ row: r, action: 'REVOKE' })}
                  >
                    {g.revoke}
                  </Button>
                ) : r.available ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDialog({ row: r, action: 'EXCLUDE' })}
                  >
                    {g.exclude}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDialog({ row: r, action: 'ALLOW' })}
                  >
                    {g.allow}
                  </Button>
                )
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {data.data?.history.length ? (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">{g.overridesHistory}</h3>
          <ul className="space-y-1 text-xs">
            {data.data.history.map((o) => (
              <li key={o.id} className="rounded-md border p-2">
                {o.tariffName}: {TARIFF_OVERRIDE_LABELS[o.mode]} · {o.reason} ·{' '}
                {o.createdBy?.fullName ?? '—'} · {formatDateTime(o.createdAt)}
                {o.revokedAt
                  ? ` · ${g.revoked}: ${o.revokeReason ?? ''} (${formatDateTime(o.revokedAt)})`
                  : ''}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.action === 'REVOKE'
                ? g.revoke
                : dialog?.action === 'ALLOW'
                  ? g.allow
                  : g.exclude}
            </DialogTitle>
            <DialogDescription>{dialog?.row.tariff.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="override-reason">{m.reason}</Label>
            <Textarea
              id="override-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button disabled={!reason.trim() || save.isPending} onClick={() => save.mutate()}>
              {m.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function HistoryTab({ groupId }: { groupId: string }) {
  const m = useMessages().sch;
  const history = useQuery({
    queryKey: ['groups', 'history', groupId],
    queryFn: () => groupsRegistryApi.history(groupId),
  });
  if (!history.data?.length) return <EmptyState title={m.noHistory} />;
  const LABELS: Record<string, string> = {
    'group.created': 'Группа создана',
    'group.updated': 'Группа изменена',
    'schedule.slot_added': 'Добавлен день расписания',
    'schedule.slot_archived': 'День убран из расписания',
    'group.tariff_override_added': 'Ручное исключение тарифа',
    'group.tariff_override_revoked': 'Исключение тарифа отменено',
  };
  return (
    <ul className="space-y-1.5" data-testid="group-history">
      {history.data.map((h) => (
        <li key={h.id} className="surface p-3 text-sm">
          <span className="font-medium">{LABELS[h.action] ?? h.action}</span>
          <span className="block text-xs text-muted-foreground">
            {h.actor?.fullName ?? 'Система'} · {formatDateTime(h.createdAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}
