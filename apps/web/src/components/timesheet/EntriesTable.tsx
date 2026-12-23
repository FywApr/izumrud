import type { TimeEntryView } from '@izumrud/shared';
import { TIME_ENTRY_STATUS_LABELS } from '@izumrud/shared';
import { useMemo, type ReactNode } from 'react';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { StatusBadge } from '@/components/common/StatusBadge';
import { useMessages } from '@/shared/i18n';
import { formatDate } from '@/shared/lib/format';
import { formatClock, splitMinutes } from './timesheet-utils';

const TONE = { OPEN: 'info', CLOSED: 'success', CORRECTED: 'warning' } as const;

/** Таблица записей рабочего времени; действия строки передаёт вызывающий (по правам). */
export function EntriesTable({
  items,
  isLoading,
  error,
  onRetry,
  emptyTitle,
  emptyDescription,
  caption,
  showEmployee,
  actions,
  footer,
}: {
  items: TimeEntryView[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  emptyTitle: string;
  emptyDescription?: string;
  caption: string;
  showEmployee: boolean;
  actions?: (e: TimeEntryView) => ReactNode;
  footer?: ReactNode;
}) {
  const t = useMessages().tsh;
  const columns = useMemo<DataTableColumn<TimeEntryView>[]>(() => {
    const cols: DataTableColumn<TimeEntryView>[] = [
      { id: 'date', header: t.columns.date, cell: ({ row }) => formatDate(row.original.workDate) },
    ];
    if (showEmployee)
      cols.push({
        id: 'employee',
        header: t.columns.employee,
        cell: ({ row }) => <span className="font-medium">{row.original.employee.fullName}</span>,
      });
    cols.push(
      {
        id: 'start',
        header: t.columns.start,
        cell: ({ row }) => (
          <span className="tabular-nums">{formatClock(row.original.startedAt)}</span>
        ),
      },
      {
        id: 'end',
        header: t.columns.end,
        cell: ({ row }) =>
          row.original.endedAt ? (
            <span className="tabular-nums">{formatClock(row.original.endedAt)}</span>
          ) : (
            <StatusBadge label={t.open} tone="info" />
          ),
      },
      {
        id: 'duration',
        header: t.columns.duration,
        cell: ({ row }) => {
          if (row.original.durationMinutes === null) return '—';
          const { h, m } = splitMinutes(row.original.durationMinutes);
          return <span className="tabular-nums">{t.duration(h, m)}</span>;
        },
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-1.5">
            <StatusBadge
              label={TIME_ENTRY_STATUS_LABELS[row.original.status]}
              tone={TONE[row.original.status]}
            />
            {row.original.correctionsCount > 0 ? (
              <span className="text-xs text-muted-foreground">
                {t.corrected(row.original.correctionsCount)}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'source',
        header: t.columns.source,
        cell: ({ row }) => t.source[row.original.source],
      },
    );
    if (actions)
      cols.push({
        id: 'actions',
        header: t.columns.actions,
        cell: ({ row }) => actions(row.original),
      });
    return cols;
  }, [t, showEmployee, actions]);
  return (
    <DataTable
      columns={columns}
      data={items}
      getRowId={(r) => r.id}
      isLoading={isLoading}
      error={error as { message?: string } | null}
      onRetry={onRetry}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      caption={caption}
      columnClassName={{ source: 'hidden lg:table-cell', duration: 'hidden sm:table-cell' }}
      footer={footer}
    />
  );
}
