import { DateField } from '@/components/common/DateField';
import {
  ATTENDANCE_STATUS_LABELS,
  LESSON_KIND_LABELS,
  PERMISSIONS,
  TIMESHEET_STATUS_LABELS,
  type TimesheetCellStatus,
  type TimesheetRow,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { AttendanceMarker } from '@/components/schedule/AttendanceMarker';
import { VoucherReportButton } from '@/components/schedule/VoucherReportDialog';
import { LessonSheet } from '@/components/schedule/LessonSheet';
import { LessonStatusBadge } from '@/components/schedule/schedule-ui';
import { addDaysIso, ruDate, shortDate } from '@/components/schedule/schedule-dates';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useAuth } from '@/shared/auth/auth-context';
import { accessBranchesApi } from '@/shared/api/children-api';
import { catalogApi } from '@/shared/api/enrollments-api';
import { toApiError } from '@/shared/api/errors';
import { attendanceApi, scheduleApi } from '@/shared/api/schedule-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { saveBlob, todayInAlmaty } from '@/shared/lib/files';

const ALL = '__all__';
const CELL_TONE: Record<TimesheetCellStatus, StatusTone> = {
  PRESENT: 'success',
  ABSENT: 'danger',
  SICK: 'warning',
  VACATION: 'info',
  NOT_ADMITTED: 'neutral',
  NOT_MARKED: 'warning',
  CANCELLED: 'neutral',
  HOLIDAY: 'neutral',
};

/**
 * Посещаемость (ТЗ 2.1.21, 2.1.24): тренер открывает свои занятия, выбирает дату и отмечает
 * каждого ребёнка отдельно; табель с фильтрами и выгрузкой в Excel; история изменений отметок.
 */
export function AttendancePage() {
  const m = useMessages().sch;
  const a = m.attendance;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'marking';
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === ALL) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const canSheet = can(PERMISSIONS.ATTENDANCE_READ) || can(PERMISSIONS.ATTENDANCE_MARK_OWN);
  return (
    <div className="space-y-5">
      <PageHeader title={a.title} description={a.subtitle} />
      <Tabs value={tab} onValueChange={(v) => set({ tab: v === 'marking' ? undefined : v })}>
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="marking">{a.my}</TabsTrigger>
          {canSheet ? <TabsTrigger value="timesheet">{a.timesheet}</TabsTrigger> : null}
          {canSheet ? <TabsTrigger value="history">{a.history}</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="marking">
          <MarkingPanel params={params} set={set} />
        </TabsContent>
        {canSheet ? (
          <TabsContent value="timesheet">
            <TimesheetPanel params={params} set={set} />
          </TabsContent>
        ) : null}
        {canSheet ? (
          <TabsContent value="history">
            <HistoryPanel />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}

type SetParams = (patch: Record<string, string | undefined>) => void;

function MarkingPanel({ params, set }: { params: URLSearchParams; set: SetParams }) {
  const m = useMessages().sch;
  const a = m.attendance;
  const { can } = useAuth();
  const today = todayInAlmaty();
  const date = params.get('date') ?? today;
  const lessonId = params.get('lesson');
  // Тренер видит свои занятия; администратор — занятия области (ТЗ 2.1.21).
  const mine = !can(PERMISSIONS.SCHEDULE_READ);
  const lessons = useQuery({
    queryKey: ['schedule', 'day', date, mine],
    queryFn: () => scheduleApi.lessons({ from: date, to: date, mine: mine || undefined }),
  });
  const list = lessons.data?.items ?? [];
  const [card, setCard] = useState<'card' | 'request' | 'reschedule' | null>(null);
  const canOpenCard = can(PERMISSIONS.SCHEDULE_READ) || can(PERMISSIONS.SCHEDULE_READ_OWN);
  // Кнопка переноса зависит от возможностей занятия (сервер): перенос напрямую или заявка на перенос.
  const lessonDetail = useQuery({
    queryKey: ['schedule', 'lesson', lessonId],
    queryFn: () => scheduleApi.lesson(lessonId!),
    enabled: lessonId !== null && (canOpenCard || can(PERMISSIONS.SCHEDULE_TRANSFER_REQUEST)),
  });
  const abilities = lessonDetail.data?.abilities;
  const moveAction: 'reschedule' | 'request' | null =
    abilities?.manage && lessonDetail.data?.status === 'SCHEDULED'
      ? 'reschedule'
      : abilities?.requestTransfer
        ? 'request'
        : null;
  const markingRef = useRef<HTMLElement>(null);
  const selectLesson = (id: string) => {
    set({ lesson: id });
    // На узком экране панель отметки — под списком занятий: прокручиваем к ней.
    if (window.matchMedia('(max-width: 1023px)').matches)
      requestAnimationFrame(() =>
        markingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(16rem,22rem)_1fr]">
      <section className="space-y-3" aria-label={a.pickLesson}>
        <div className="flex items-center gap-1.5">
          <Button
            size="icon"
            variant="outline"
            aria-label="Предыдущий день"
            onClick={() => set({ date: addDaysIso(date, -1), lesson: undefined })}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <DateField
            clearable
            aria-label={a.date}
            value={date}
            onChange={(v) => set({ date: v || undefined, lesson: undefined })}
          />
          <Button
            size="icon"
            variant="outline"
            aria-label="Следующий день"
            onClick={() => set({ date: addDaysIso(date, 1), lesson: undefined })}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <p className="text-sm font-medium">{shortDate(date, m.days)}</p>
        {list.length === 0 ? (
          <EmptyState title={a.noLessons} />
        ) : (
          <ul className="space-y-1.5" data-testid="day-lessons">
            {list.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  onClick={() => selectLesson(l.id)}
                  className={cn(
                    'w-full rounded-lg border p-3 text-left text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    l.id === lessonId && 'border-primary bg-primary/5',
                  )}
                  aria-pressed={l.id === lessonId}
                >
                  <span className="flex items-center justify-between gap-2 font-semibold tabular-nums">
                    {l.startTime}–{l.endTime}
                    <LessonStatusBadge status={l.displayStatus} />
                  </span>
                  <span className="block font-medium break-words">{l.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {l.hall.name} · {l.coach.fullName}
                  </span>
                  {l.attendance ? (
                    <span className="block text-xs">
                      {a.progress(l.attendance.marked, l.attendance.expected)}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={a.marking} className="min-w-0 scroll-mt-20" ref={markingRef}>
        {lessonId ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {canOpenCard ? (
                <Button size="sm" variant="outline" onClick={() => setCard('card')}>
                  {a.lessonCard}
                </Button>
              ) : null}
              {moveAction ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCard(moveAction)}
                  data-testid="attendance-request-transfer"
                >
                  {moveAction === 'reschedule' ? m.lesson.reschedule : m.lesson.requestTransfer}
                </Button>
              ) : null}
            </div>
            <AttendanceMarker key={lessonId} lessonId={lessonId} />
            <LessonSheet
              lessonId={card ? lessonId : null}
              openRequest={card === 'request'}
              openReschedule={card === 'reschedule'}
              onClose={() => setCard(null)}
            />
          </div>
        ) : (
          <EmptyState title={a.pickLesson} />
        )}
      </section>
    </div>
  );
}

function TimesheetPanel({ params, set }: { params: URLSearchParams; set: SetParams }) {
  const m = useMessages().sch;
  const a = m.attendance;
  const { can } = useAuth();
  const today = todayInAlmaty();
  const query = {
    from: params.get('from') ?? addDaysIso(today, -13),
    to: params.get('to') ?? today,
    branchId: params.get('branchId') ?? undefined,
    groupId: params.get('groupId') ?? undefined,
    coachId: params.get('coachId') ?? undefined,
    page: Number(params.get('page') ?? 1),
    pageSize: 50,
  };
  const sheet = useQuery({
    queryKey: ['attendance', 'timesheet', query],
    queryFn: () => attendanceApi.timesheet(query),
    placeholderData: keepPreviousData,
  });
  const branches = useQuery({
    queryKey: ['access-branches', 'attendance.read'],
    queryFn: () => accessBranchesApi.list('attendance.read'),
    enabled: can(PERMISSIONS.ATTENDANCE_READ),
  });
  const groups = useQuery({
    queryKey: ['groups', 'by-branch', query.branchId],
    queryFn: () => catalogApi.groups({ branchId: query.branchId }),
    enabled: can(PERMISSIONS.GROUPS_READ),
  });
  const coaches = useQuery({
    queryKey: ['coaches', query.branchId],
    queryFn: () => catalogApi.coaches({ branchId: query.branchId }),
    enabled: can(PERMISSIONS.GROUPS_READ),
  });
  const exportXlsx = useMutation({
    mutationFn: () => attendanceApi.exportTimesheet({ ...query, page: 1, pageSize: 50 }),
    onSuccess: (blob) => {
      saveBlob(blob, `timesheet_${query.from}_${query.to}.xlsx`);
      toast.success(a.exported);
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  const columns = useMemo<DataTableColumn<TimesheetRow>[]>(
    () => [
      {
        id: 'date',
        header: a.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {ruDate(row.original.date)} {row.original.startTime}
          </span>
        ),
      },
      {
        id: 'child',
        header: a.child,
        cell: ({ row }) => (
          <span className="min-w-36 break-words">{row.original.child.fullName}</span>
        ),
      },
      {
        id: 'lesson',
        header: a.lesson,
        cell: ({ row }) => (
          <span className="min-w-32 break-words">
            {row.original.group ?? LESSON_KIND_LABELS[row.original.kind]}
          </span>
        ),
      },
      { id: 'coach', header: m.calendar.coach, cell: ({ row }) => row.original.coach },
      { id: 'branch', header: m.calendar.branch, cell: ({ row }) => row.original.branch },
      {
        id: 'status',
        header: a.mark,
        cell: ({ row }) => (
          <StatusBadge
            label={TIMESHEET_STATUS_LABELS[row.original.status]}
            tone={CELL_TONE[row.original.status]}
          />
        ),
      },
      { id: 'comment', header: m.comment, cell: ({ row }) => row.original.comment ?? '' },
    ],
    [a, m],
  );
  const s = sheet.data?.summary;
  return (
    <div className="space-y-3">
      <section
        className="surface grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
        aria-label="Фильтры"
      >
        <div className="space-y-1">
          <Label htmlFor="ts-from" className="text-[11px] text-muted-foreground">
            {a.from}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="ts-from"
            value={query.from}
            onChange={(v) => set({ from: v, page: undefined })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ts-to" className="text-[11px] text-muted-foreground">
            {a.to}
          </Label>
          <DateField
            className="h-12 rounded-xl"
            clearable
            id="ts-to"
            value={query.to}
            onChange={(v) => set({ to: v, page: undefined })}
          />
        </div>
        <FilterSelect
          className="w-full lg:w-full lg:max-w-none"
          label={m.calendar.branch}
          value={query.branchId ?? ALL}
          onChange={(v) => set({ branchId: v, groupId: undefined, page: undefined })}
          options={[
            { value: ALL, label: m.all },
            ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <FilterSelect
          className="w-full lg:w-full lg:max-w-none"
          label={m.calendar.group}
          value={query.groupId ?? ALL}
          onChange={(v) => set({ groupId: v, page: undefined })}
          options={[
            { value: ALL, label: m.all },
            ...(groups.data ?? []).map((g) => ({ value: g.id, label: g.name })),
          ]}
        />
        <FilterSelect
          className="w-full lg:w-full lg:max-w-none"
          label={m.calendar.coach}
          value={query.coachId ?? ALL}
          onChange={(v) => set({ coachId: v, page: undefined })}
          options={[
            { value: ALL, label: m.all },
            ...(coaches.data ?? []).map((c) => ({ value: c.id, label: c.fullName })),
          ]}
        />
        <Button
          variant="outline"
          disabled={exportXlsx.isPending}
          onClick={() => exportXlsx.mutate()}
          data-testid="timesheet-export"
        >
          <Download aria-hidden />
          {a.export}
        </Button>
        <VoucherReportButton />
      </section>
      {s ? (
        <div
          className="flex flex-wrap gap-2 text-xs"
          aria-label={a.summary}
          data-testid="timesheet-summary"
        >
          {(Object.keys(s) as TimesheetCellStatus[]).map((k) => (
            <StatusBadge
              key={k}
              label={`${TIMESHEET_STATUS_LABELS[k]}: ${s[k]}`}
              tone={CELL_TONE[k]}
            />
          ))}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{a.cancelledNote}</p>
      <DataTable
        columns={columns}
        data={sheet.data?.items ?? []}
        getRowId={(r) => `${r.lessonId}:${r.child.id}`}
        isLoading={sheet.isLoading}
        error={sheet.error}
        emptyTitle={a.emptySheet}
        caption={a.timesheet}
      />
      {sheet.data ? (
        <Pagination
          page={sheet.data.meta.page}
          total={sheet.data.meta.total}
          pageSize={sheet.data.meta.pageSize}
          onPageChange={(p) => set({ page: String(p) })}
          entityLabel="строк"
        />
      ) : null}
    </div>
  );
}

function HistoryPanel() {
  const m = useMessages().sch;
  const today = todayInAlmaty();
  const history = useQuery({
    queryKey: ['attendance', 'history', 'all'],
    queryFn: () => attendanceApi.history({ from: addDaysIso(today, -30), to: today }),
  });
  if (!history.data?.length) return <EmptyState title={m.noHistory} />;
  return (
    <ul className="space-y-1.5" data-testid="attendance-history">
      {history.data.map((h) => (
        <li key={h.id} className="surface p-3 text-sm">
          <p className="font-medium break-words">
            {h.child.fullName} · {h.lesson.title} {ruDate(h.lesson.date)} {h.lesson.startTime}
          </p>
          <p>
            {h.fromStatus ? ATTENDANCE_STATUS_LABELS[h.fromStatus] : '—'} →{' '}
            {ATTENDANCE_STATUS_LABELS[h.toStatus]}
            {h.reason ? ` · ${h.reason}` : ''}
          </p>
          <p className="text-xs text-muted-foreground">
            {h.actor?.fullName ?? '—'} · {formatDateTime(h.createdAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
