import {
  CLIENT_WORK_EVENT_STATUSES,
  CLIENT_WORK_EVENT_STATUS_LABELS,
  CONTACT_TYPE_LABELS,
  CRM_EVENT_STATUS_LABELS,
  MY_BASE_SECTION_LABELS,
  type ClientWorkEventStatus,
  type ClientWorkPriority,
  type MyBaseEventList,
  type MyBaseEventView,
  type MyBaseSection,
} from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, EyeOff, Gift, MessageSquareHeart, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge, type StatusTone } from '@/components/common/StatusBadge';
import { CrmActionButtons } from '@/components/crm/CrmActionButtons';
import { EVENT_TONE } from '@/components/crm/crm-ui';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toApiError, type ApiError } from '@/shared/api/errors';
import {
  myBaseApi,
  myBaseKeys,
  type MyBaseEventsQuery,
  type MyBaseScopeQuery,
} from '@/shared/api/my-base-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { ContactDialog, EventCrmDialog, NpsDialog } from './MyBaseDialogs';
import { RiskBadges } from './MyBaseChildren';
import { STICKY_ACTIONS, dateOnly, fill, type MyBaseFilters } from './my-base-logic';

const PRIORITY_TONE: Record<ClientWorkPriority, StatusTone> = {
  HIGH: 'danger',
  NORMAL: 'info',
  LOW: 'neutral',
};
const STATUS_TONE: Record<ClientWorkEventStatus, StatusTone> = {
  OPEN: 'info',
  DONE: 'success',
  DISMISSED: 'neutral',
};
const CRM_KINDS = ['CALL', 'MESSAGE'] as const;

type DialogState =
  | { kind: 'contact' | 'complete' | 'nps'; event: MyBaseEventView }
  | { kind: 'congratulate' | 'nps-survey'; event: MyBaseEventView }
  | null;

function DismissButton({ event }: { event: MyBaseEventView }) {
  const messages = useMessages();
  const m = messages.mb.events;
  const queryClient = useQueryClient();
  const mutation = useMutation<unknown, ApiError>({
    mutationFn: () => myBaseApi.dismiss(event.id),
    onSuccess: () => {
      toast.success(m.dismissed);
      void queryClient.invalidateQueries({ queryKey: myBaseKeys.all });
    },
    onError: (e) => toast.error(toApiError(e).message),
  });
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" disabled={mutation.isPending}>
          <EyeOff aria-hidden />
          {m.dismiss}
          <span className="sr-only">: {event.child.fullName}</span>
        </Button>
      }
      title={m.dismissConfirmTitle}
      description={m.dismissConfirmText}
      confirmLabel={m.dismiss}
      onConfirm={() => mutation.mutateAsync().catch(() => undefined)}
    />
  );
}

export function MyBaseEvents({
  section,
  filters,
  scope,
  canManage,
  update,
}: {
  section: MyBaseSection;
  filters: MyBaseFilters;
  scope: MyBaseScopeQuery;
  canManage: boolean;
  update: (patch: Partial<Record<string, string | undefined>>) => void;
}) {
  const messages = useMessages();
  const m = messages.mb;
  const [dialog, setDialog] = useState<DialogState>(null);
  // Риск вычисляется и всегда «открыт» — фильтр статуса только у хранимых событий.
  const status = section === 'RISK' ? undefined : filters.eventStatus;
  const query: MyBaseEventsQuery = {
    ...scope,
    section,
    status,
    page: filters.page,
    pageSize: filters.pageSize,
  };
  const list = useQuery<MyBaseEventList, ApiError>({
    queryKey: myBaseKeys.events(query),
    queryFn: () => myBaseApi.events(query),
    enabled: Boolean(scope.organizationId),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo<DataTableColumn<MyBaseEventView>[]>(() => {
    const actions = (e: MyBaseEventView) => {
      if (!canManage) return null;
      const open = e.status === 'OPEN';
      const items = [];
      if (e.section === 'RISK') {
        items.push(
          <Button
            key="contact"
            size="sm"
            variant="outline"
            onClick={() => setDialog({ kind: 'contact', event: e })}
          >
            <CheckCircle2 aria-hidden />
            {m.rowActions.contact}
            <span className="sr-only">: {e.child.fullName}</span>
          </Button>,
        );
      } else if (open) {
        if (e.section === 'POSITIVE')
          items.push(
            <Button
              key="congratulate"
              size="sm"
              onClick={() => setDialog({ kind: 'congratulate', event: e })}
            >
              <Gift aria-hidden />
              {m.events.congratulate}
              <span className="sr-only">: {e.child.fullName}</span>
            </Button>,
            <DismissButton key="dismiss" event={e} />,
          );
        else
          items.push(
            <Button
              key="complete"
              size="sm"
              onClick={() => setDialog({ kind: 'complete', event: e })}
            >
              <CheckCircle2 aria-hidden />
              {m.events.complete}
              <span className="sr-only">: {e.child.fullName}</span>
            </Button>,
          );
      } else if (e.section === 'CARE' && e.status === 'DONE') {
        items.push(
          <Button
            key="nps"
            size="sm"
            variant="outline"
            onClick={() => setDialog({ kind: 'nps', event: e })}
          >
            <MessageSquareHeart aria-hidden />
            {m.events.nps}
            <span className="sr-only">: {e.child.fullName}</span>
          </Button>,
          <Button
            key="nps-survey"
            size="sm"
            variant="ghost"
            onClick={() => setDialog({ kind: 'nps-survey', event: e })}
          >
            <Send aria-hidden />
            {m.events.npsSurvey}
            <span className="sr-only">: {e.child.fullName}</span>
          </Button>,
        );
      }
      const crm =
        open && e.section !== 'POSITIVE' ? (
          <CrmActionButtons
            key="crm"
            childId={e.child.id}
            branchId={e.branch?.id}
            taskId={e.task?.id}
            kinds={CRM_KINDS}
            className="gap-1"
            organizationId={scope.organizationId}
            showHint={false}
          />
        ) : null;
      return (
        <div className="flex min-w-48 flex-wrap items-center gap-1">
          {items}
          {crm}
        </div>
      );
    };
    return [
      {
        id: 'child',
        header: m.events.child,
        cell: ({ row }) => (
          <div className="min-w-36">
            <Link
              to={`/children/${row.original.child.id}`}
              className="font-medium text-primary hover:underline"
            >
              {row.original.child.fullName}
            </Link>
            {row.original.branch ? (
              <span className="block text-xs text-muted-foreground">
                {row.original.branch.name}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: 'reason',
        header: m.events.reason,
        cell: ({ row }) => {
          const e = row.original;
          return (
            <div className="max-w-64 min-w-40 space-y-1">
              <span className="block font-medium">{e.typeLabel}</span>
              {e.section === 'RISK' ? (
                <RiskBadges reasons={e.riskReasons} />
              ) : e.reason && e.reason !== e.typeLabel ? (
                <span className="block break-words text-muted-foreground">{e.reason}</span>
              ) : null}
              {e.occasionOn ? (
                <span className="block text-xs text-muted-foreground">
                  {m.events.occasion}: {dateOnly(e.occasionOn)}
                </span>
              ) : null}
              {e.sourceNote ? (
                <span className="block text-xs text-muted-foreground">{e.sourceNote}</span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'responsible',
        header: m.events.responsible,
        cell: ({ row }) => row.original.responsible?.fullName ?? '—',
      },
      {
        id: 'due',
        header: m.events.dueOn,
        cell: ({ row }) => {
          const e = row.original;
          return (
            <span
              className={cn(
                'inline-flex flex-col items-start gap-0.5 whitespace-nowrap rounded-md px-1.5 py-1',
                e.overdue && 'bg-red-50 text-red-800 ring-1 ring-red-600/20',
              )}
              data-testid="event-due"
              data-overdue={e.overdue ? 'true' : 'false'}
            >
              {e.dueOn ? dateOnly(e.dueOn) : m.table.noDue}
              {e.overdue ? <StatusBadge tone="danger" label={m.table.overdue} /> : null}
            </span>
          );
        },
      },
      {
        id: 'priority',
        header: m.events.priority,
        cell: ({ row }) => (
          <StatusBadge
            tone={PRIORITY_TONE[row.original.priority]}
            label={m.events.priorities[row.original.priority]}
          />
        ),
      },
      {
        id: 'lastContact',
        header: m.events.lastContact,
        cell: ({ row }) => {
          const c = row.original.lastContact;
          return c ? (
            <span className="block whitespace-nowrap">
              {formatDateTime(c.at)}
              <span className="block text-xs text-muted-foreground">
                {CONTACT_TYPE_LABELS[c.type]}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{m.table.noContact}</span>
          );
        },
      },
      {
        id: 'recommended',
        header: m.events.recommended,
        cell: ({ row }) => (
          <span className="block max-w-56 min-w-36 break-words">
            {row.original.recommendedAction}
          </span>
        ),
      },
      {
        id: 'status',
        header: m.events.status,
        cell: ({ row }) => {
          const e = row.original;
          return (
            <span className="flex flex-col items-start gap-1">
              <StatusBadge
                tone={STATUS_TONE[e.status]}
                label={CLIENT_WORK_EVENT_STATUS_LABELS[e.status]}
              />
              {e.task ? (
                <Link
                  className="text-xs whitespace-nowrap text-primary hover:underline"
                  to={`/tasks/${e.task.id}`}
                >
                  {m.events.task} {e.task.number}
                </Link>
              ) : null}
              {e.crmEvent ? (
                <span className="text-xs text-muted-foreground">
                  {m.events.crm}:{' '}
                  <StatusBadge
                    tone={EVENT_TONE[e.crmEvent.status]}
                    label={CRM_EVENT_STATUS_LABELS[e.crmEvent.status]}
                  />
                </span>
              ) : null}
            </span>
          );
        },
      },
      {
        id: 'actions',
        header: m.events.actions,
        cell: ({ row }) => actions(row.original),
      },
    ];
  }, [m, canManage, scope.organizationId]);

  const sectionName = MY_BASE_SECTION_LABELS[section];
  return (
    <section className="min-w-0 space-y-3" aria-label={sectionName}>
      {section !== 'RISK' ? (
        <FilterBar
          hasActiveFilters={filters.eventStatus !== 'OPEN'}
          onReset={() => update({ eventStatus: undefined })}
        >
          <FilterSelect
            label={m.filters.eventStatus}
            value={filters.eventStatus}
            onChange={(v) => update({ eventStatus: v === 'OPEN' ? undefined : v })}
            options={[
              ...CLIENT_WORK_EVENT_STATUSES.map((s) => ({
                value: s,
                label: CLIENT_WORK_EVENT_STATUS_LABELS[s],
              })),
              { value: 'ALL', label: m.filters.eventStatusAll },
            ]}
          />
        </FilterBar>
      ) : null}
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(e) => e.id}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        caption={fill(m.events.caption, { name: sectionName })}
        columnClassName={STICKY_ACTIONS}
        emptyTitle={m.events.empty}
        emptyDescription={m.events.emptyDescription[section]}
        footer={
          list.data && list.data.meta.total > 0 ? (
            <Pagination
              page={list.data.meta.page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              entityLabel={m.events.entity}
              onPageChange={(p) => update({ page: String(p) })}
              onPageSizeChange={(s) => update({ pageSize: String(s) })}
            />
          ) : null
        }
      />

      {dialog?.kind === 'contact' ? (
        <ContactDialog child={dialog.event.child} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'complete' ? (
        <ContactDialog
          child={dialog.event.child}
          event={dialog.event}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'nps' ? (
        <NpsDialog event={dialog.event} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'congratulate' || dialog?.kind === 'nps-survey' ? (
        <EventCrmDialog event={dialog.event} kind={dialog.kind} onClose={() => setDialog(null)} />
      ) : null}
    </section>
  );
}
