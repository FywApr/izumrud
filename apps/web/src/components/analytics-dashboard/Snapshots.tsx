import { zodResolver } from '@hookform/resolvers/zod';
import type { KpiCard, KpiFinanceBlock, KpiSnapshotInfo, KpiSnapshotView } from '@izumrud/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { ErrorState } from '@/components/common/ErrorState';
import { FormField } from '@/components/common/FormField';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { MonthField } from '@/components/common/MonthField';
import { formatMonthRu } from '@/components/common/month-utils';
import { Pagination } from '@/components/common/Pagination';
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { toApiError } from '@/shared/api/errors';
import { analyticsDashboardApi } from '@/shared/api/analytics-dashboard-api';
import { useMessages } from '@/shared/i18n';
import { formatDateTime } from '@/shared/lib/format';
import { todayInAlmaty } from '@/shared/lib/files';
import { BranchesTable } from './BranchesTable';
import { FinanceBlock } from './FinanceBlock';
import { KpiCardView } from './KpiCardView';
import { periodText } from './kpi-format';
import { snapshotKeys } from './snapshot-keys';

const newKey = (): string => {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthName = formatMonthRu;

/** Последние 24 месяца (включая текущий) для фильтра списка снимков. */
const lastMonths = (count: number): string[] => {
  const [y, m] = todayInAlmaty().slice(0, 7).split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
};

/** Зафиксированные значения не раскрываются в живую детализацию: данные источника могли измениться. */
const frozen = (card: KpiCard): KpiCard => ({ ...card, drills: [] });
const frozenFinance = (f: KpiFinanceBlock): KpiFinanceBlock => ({
  ...f,
  charged: frozen(f.charged),
  paid: frozen(f.paid),
  turnover: frozen(f.turnover),
  debt: frozen(f.debt),
  positiveBalances: frozen(f.positiveBalances),
});
const noDrill = () => undefined;

/** Фиксация показателей организации за месяц (analytics.snapshots.manage). Ключ повтора — на открытие диалога. */
export function FixSnapshotDialog({
  organizationId,
  organizationName,
  onOpenChange,
  onFixed,
}: {
  organizationId: string | undefined;
  organizationName?: string | undefined;
  onOpenChange: (open: boolean) => void;
  onFixed: (snapshot: KpiSnapshotView) => void;
}) {
  const t = useMessages().ad.snapshots;
  const qc = useQueryClient();
  const today = todayInAlmaty();
  const thisMonth = today.slice(0, 7);
  const [requestKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () =>
      z.object({
        month: z
          .string()
          .regex(MONTH_RE, t.monthInvalid)
          .refine((v) => v <= thisMonth, t.monthFuture),
      }),
    [t.monthInvalid, t.monthFuture, thisMonth],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { month: thisMonth },
  });
  const mutation = useMutation({
    mutationFn: (v: Values) =>
      analyticsDashboardApi.createSnapshot({ organizationId, month: `${v.month}-01`, requestKey }),
    onSuccess: (snapshot) => {
      toast.success(t.done(snapshot.version));
      void qc.invalidateQueries({ queryKey: snapshotKeys.all });
      onOpenChange(false);
      onFixed(snapshot);
    },
    onError: (e) => {
      const err = toApiError(e);
      const details = err.details?.flatMap((d) => d.messages).filter(Boolean);
      setError(
        details && details.length > 0
          ? details.join('; ')
          : err.status === 0
            ? t.failed
            : err.message || t.failed,
      );
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !mutation.isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.fixTitle}</DialogTitle>
          <DialogDescription>{t.fixDescription}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={form.handleSubmit((v) => {
            setError(null);
            mutation.mutate(v);
          })}
        >
          {organizationName ? (
            <p className="text-sm">
              {t.organization}: <strong>{organizationName}</strong>
            </p>
          ) : null}
          <FormField label={t.month} required error={form.formState.errors.month}>
            <Controller
              control={form.control}
              name="month"
              render={({ field }) => (
                <MonthField
                  label={t.month}
                  max={thisMonth}
                  value={field.value}
                  onChange={field.onChange}
                />
              )}
            />
          </FormField>
          <p className="text-sm text-muted-foreground">{t.fixConfirmNote}</p>
          {error ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={mutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" disabled={mutation.isPending} data-testid="snapshot-fix-submit">
              {mutation.isPending ? t.confirming : t.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

function SnapshotBody({ id }: { id: string }) {
  const t = useMessages().ad.snapshots;
  const q = useQuery({
    queryKey: snapshotKeys.one(id),
    queryFn: () => analyticsDashboardApi.snapshot(id),
  });
  if (q.isLoading) return <LoadingSkeleton variant="card" />;
  if (q.isError || !q.data)
    return <ErrorState error={q.error} title={t.loadError} onRetry={() => void q.refetch()} />;
  const s = q.data;
  return (
    <div className="space-y-5" data-testid="snapshot-view">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Meta label={t.meta.month}>{monthName(s.month)}</Meta>
        <Meta label={t.meta.version}>{s.version}</Meta>
        <Meta label={t.meta.period}>{periodText(s.period)}</Meta>
        <Meta label={t.meta.methodology}>{s.methodologyVersion}</Meta>
        <Meta label={t.meta.author}>{s.fixedBy?.fullName ?? t.noAuthor}</Meta>
        <Meta label={t.meta.fixedAt}>{formatDateTime(s.fixedAt)}</Meta>
      </dl>
      <p className="text-xs text-muted-foreground">{t.immutable}</p>
      <p className="text-xs text-muted-foreground">
        {s.sections.fot ? t.fotIncluded : t.fotExcluded}
      </p>
      <section className="space-y-2" aria-label={t.sections.cards}>
        <h3 className="text-base font-semibold">{t.sections.cards}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {s.payload.dashboard.cards.map((c) => (
            <KpiCardView key={c.code} card={frozen(c)} onDrill={noDrill} />
          ))}
        </div>
      </section>
      <section className="space-y-2" aria-label={t.sections.finance}>
        <h3 className="text-base font-semibold">{t.sections.finance}</h3>
        <FinanceBlock data={frozenFinance(s.payload.finance)} onDrill={noDrill} />
      </section>
      <section className="space-y-2" aria-label={t.sections.branches}>
        <h3 className="text-base font-semibold">{t.sections.branches}</h3>
        <BranchesTable rows={s.payload.branches.rows} query="" />
      </section>
    </div>
  );
}

function SnapshotList({
  organizationId,
  onOpen,
}: {
  organizationId: string | undefined;
  onOpen: (id: string) => void;
}) {
  const t = useMessages().ad.snapshots;
  const [month, setMonth] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const query = {
    organizationId,
    month: MONTH_RE.test(month) ? `${month}-01` : undefined,
    page,
    pageSize,
  };
  const list = useQuery({
    queryKey: snapshotKeys.list(query),
    queryFn: () => analyticsDashboardApi.snapshots(query),
    placeholderData: keepPreviousData,
  });
  const columns = useMemo<DataTableColumn<KpiSnapshotInfo>[]>(
    () => [
      {
        id: 'month',
        header: t.cols.month,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{monthName(row.original.month)}</span>
        ),
      },
      {
        id: 'version',
        header: t.cols.version,
        cell: ({ row }) => <span className="tabular-nums">v{row.original.version}</span>,
      },
      {
        id: 'period',
        header: t.cols.period,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{periodText(row.original.period)}</span>
        ),
      },
      {
        id: 'fixedAt',
        header: t.cols.fixedAt,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.fixedAt)}</span>
        ),
      },
      {
        id: 'author',
        header: t.cols.author,
        cell: ({ row }) => row.original.fixedBy?.fullName ?? '—',
      },
      {
        id: 'methodology',
        header: t.cols.methodology,
        cell: ({ row }) => row.original.methodologyVersion,
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t.cols.actions}</span>,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${t.openSnapshot}: ${monthName(row.original.month)}, v${row.original.version}`}
            onClick={() => onOpen(row.original.id)}
          >
            <Eye aria-hidden />
          </Button>
        ),
      },
    ],
    [t, onOpen],
  );
  const monthOptions = useMemo(() => {
    const list = lastMonths(24);
    return month && !list.includes(month) ? [month, ...list] : list;
  }, [month]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor="snap-month" className="text-xs text-muted-foreground">
            {t.filterMonth}
          </Label>
          <select
            id="snap-month"
            className="h-10 w-52 rounded-lg border border-input bg-card px-2.5 text-sm capitalize"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t.allMonths}</option>
            {monthOptions.map((v) => (
              <option key={v} value={v}>
                {formatMonthRu(v)}
              </option>
            ))}
          </select>
        </div>
        {month ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setMonth('')}>
            {t.allMonths}
          </Button>
        ) : null}
      </div>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyText}
        caption={t.listTitle}
        footer={
          list.data ? (
            <Pagination
              page={list.data.meta.page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              entityLabel="снимков"
            />
          ) : null
        }
      />
    </div>
  );
}

/** Список версий снимков и просмотр выбранного (analytics.snapshots.read). */
export function SnapshotsSheet({
  open,
  onOpenChange,
  organizationId,
  initialId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string | undefined;
  initialId?: string | null;
}) {
  const t = useMessages().ad.snapshots;
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setSelected(null);
      }}
    >
      <SheetContent side="right" className="w-full gap-2 sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{selected ? t.viewTitle : t.listTitle}</SheetTitle>
          <SheetDescription>{t.listDescription}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
          {selected ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ml-2"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft aria-hidden />
                {t.back}
              </Button>
              <SnapshotBody key={selected} id={selected} />
            </>
          ) : (
            <SnapshotList organizationId={organizationId} onOpen={setSelected} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
