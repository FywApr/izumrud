import {
  ACCOUNTING_REQUEST_TYPES,
  ACCOUNTING_REQUEST_TYPE_LABELS,
  TASK_KIND_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  type AccountingRequestType,
  type TaskListItem,
  type TaskStatus,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, PauseCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MyGroupsToggle } from '@/components/accounting/MyGroupsToggle';
import { useAccountingScope } from '@/components/accounting/use-accounting-scope';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { tasksApi, type TasksQuery } from '@/shared/api/care-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';

const ALL = '__all__';

const STATUS_TONES: Record<TaskStatus, StatusTone> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  IN_PROGRESS: 'info',
  NEEDS_INFO: 'warning',
  ON_APPROVAL: 'warning',
  DONE: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <StatusBadge tone={STATUS_TONES[status]} label={TASK_STATUS_LABELS[status]} />;
}

function TaskRow({ task }: { task: TaskListItem }) {
  const m = useMessages().care.tasks;
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="task-row">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/tasks/${task.id}`}
            className="font-semibold hover:text-primary hover:underline"
          >
            {task.number} ·{' '}
            {task.requestType
              ? ACCOUNTING_REQUEST_TYPE_LABELS[task.requestType]
              : TASK_KIND_LABELS[task.kind]}
          </Link>
          <TaskStatusBadge status={task.status} />
          {task.isOverdue ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600">
              <AlarmClock className="size-3.5" aria-hidden />
              {m.overdueBadge}
            </span>
          ) : null}
          {task.isPaused ? (
            <span className="inline-flex items-center gap-1 text-xs text-amber-700">
              <PauseCircle className="size-3.5" aria-hidden />
              {m.paused}
            </span>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {task.child ? `${task.child.fullName} · ` : ''}
          {task.branch ? `${task.branch.name} · ` : `${m.organizationLevel} · `}
          {m.assignee}: {task.assignee?.fullName ?? '—'}
        </p>
        {task.financialOperationRef ? (
          <p className="text-xs">
            {m.operation}: {task.financialOperationRef}
          </p>
        ) : null}
      </div>
      <div className="text-right text-xs text-muted-foreground">
        {task.dueAt ? (
          <p className={task.isOverdue ? 'font-medium text-rose-600' : ''}>
            {m.due}: {formatDateTime(task.dueAt)}
          </p>
        ) : null}
        <p>
          {m.updated}: {formatDateTime(task.updatedAt)}
        </p>
      </div>
    </li>
  );
}

/** Реестр задач с фильтрами по типу, статусу, ответственному (ТЗ 2.1.29). */
export function TaskList({
  base,
  showMineFilters = false,
}: {
  base: TasksQuery;
  showMineFilters?: boolean;
}) {
  const m = useMessages().care;
  const [status, setStatus] = useState<string>(ALL);
  const [type, setType] = useState<string>(ALL);
  const [assignee, setAssignee] = useState<string>(ALL);
  const [mine, setMine] = useState(false);
  const [myGroups, setMyGroups] = useState(false);
  const { eligible: accountingScope } = useAccountingScope();
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useState(1);
  const query: TasksQuery = {
    ...base,
    ...(status !== ALL ? { status: status as TaskStatus } : {}),
    ...(type === 'GENERAL' || type === 'MEMO' || type === 'FRANCHISE'
      ? { kind: type }
      : type !== ALL
        ? { requestType: type as AccountingRequestType }
        : {}),
    ...(assignee !== ALL ? { assigneeId: assignee } : {}),
    ...(mine ? { mine: true } : {}),
    ...(myGroups ? { myGroups: true } : {}),
    ...(overdue ? { overdue: true } : {}),
    page,
    pageSize: 20,
  };
  const tasks = useQuery({ queryKey: ['tasks', query], queryFn: () => tasksApi.list(query) });
  const assignees = new Map<string, string>();
  for (const t of tasks.data?.items ?? [])
    if (t.assignee) assignees.set(t.assignee.id, t.assignee.fullName);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label={m.tasks.filterType}
          value={type}
          onChange={(v) => {
            setType(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: m.common.all },
            ...ACCOUNTING_REQUEST_TYPES.map((t) => ({
              value: t,
              label: ACCOUNTING_REQUEST_TYPE_LABELS[t],
            })),
            { value: 'GENERAL', label: TASK_KIND_LABELS.GENERAL },
            { value: 'MEMO', label: TASK_KIND_LABELS.MEMO },
            { value: 'FRANCHISE', label: TASK_KIND_LABELS.FRANCHISE },
          ]}
        />
        <FilterSelect
          label={m.tasks.filterStatus}
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: m.common.all },
            ...TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABELS[s] })),
          ]}
        />
        <FilterSelect
          label={m.tasks.filterAssignee}
          value={assignee}
          onChange={(v) => {
            setAssignee(v);
            setPage(1);
          }}
          options={[
            { value: ALL, label: m.common.any },
            ...[...assignees].map(([id, name]) => ({ value: id, label: name })),
          ]}
        />
        {showMineFilters ? (
          <>
            <Button
              variant={mine ? 'default' : 'outline'}
              aria-pressed={mine}
              onClick={() => setMine((v) => !v)}
            >
              {m.tasks.mine}
            </Button>
            {accountingScope ? (
              <MyGroupsToggle
                value={myGroups}
                onChange={(v) => {
                  setMyGroups(v);
                  setPage(1);
                }}
              />
            ) : null}
            <Button
              variant={overdue ? 'default' : 'outline'}
              aria-pressed={overdue}
              onClick={() => setOverdue((v) => !v)}
            >
              {m.tasks.overdue}
            </Button>
          </>
        ) : null}
      </div>
      {tasks.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : (tasks.data?.items.length ?? 0) === 0 ? (
        <EmptyState title={m.tasks.empty} />
      ) : (
        <ul className="surface divide-y divide-border/60 px-4">
          {tasks.data?.items.map((t) => (
            <TaskRow key={t.id} task={t} />
          ))}
        </ul>
      )}
      {tasks.data && tasks.data.meta.totalPages > 1 ? (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            ←
          </Button>
          <span className="self-center text-sm">
            {page} / {tasks.data.meta.totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= tasks.data.meta.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            →
          </Button>
        </div>
      ) : null}
    </div>
  );
}
