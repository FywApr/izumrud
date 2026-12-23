import {
  FULFILLMENT_ITEM_KIND_LABELS,
  PERMISSIONS,
  type FulfillmentChangeView,
  type FulfillmentDeliveryView,
  type FulfillmentItemRow,
  type TransferActView,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FilePlus2, Lock, PackageOpen, Plus, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Pagination } from '@/components/common/Pagination';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { franchiseLaunchApi } from '@/shared/api/franchise-launch-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { saveBlob } from '@/shared/lib/files';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { ActionError } from '../launch/LaunchBits';
import { ActFormBadge } from './ActTemplateEditor';
import { fulfillmentKeys, isForbidden } from '../launch/launch-utils';
import {
  ConfirmDeliveryDialog,
  DeliveryDialog,
  EntitlementChangeDialog,
  VoidDeliveryDialog,
} from './FulfillmentDialogs';

function Section({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

type Dialogs =
  | { kind: 'delivery'; itemId?: string }
  | { kind: 'change' }
  | { kind: 'confirm'; delivery: FulfillmentDeliveryView }
  | { kind: 'void'; delivery: FulfillmentDeliveryView }
  | null;

/** Вкладка «Исполнение пакета» (ТЗ 2.5.17): положено / передано / получено / остаток, передачи, изменения и акты. */
export function FulfillmentTab({ organizationId }: { organizationId: string }) {
  const all = useMessages().frl;
  const t = all.fulfillment;
  const { can, canNetwork } = useAuth();
  const canRead = can(PERMISSIONS.FRANCHISE_FULFILLMENT_READ);
  const canManage =
    can(PERMISSIONS.FRANCHISE_FULFILLMENT_MANAGE) &&
    canNetwork(PERMISSIONS.FRANCHISE_FULFILLMENT_MANAGE);
  const canConfirm = can(PERMISSIONS.FRANCHISE_FULFILLMENT_CONFIRM);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const summary = useQuery({
    queryKey: fulfillmentKeys.summary(organizationId),
    queryFn: () => franchiseLaunchApi.fulfillment(organizationId),
    enabled: canRead,
  });
  if (!canRead)
    return <EmptyState icon={Lock} title={t.forbiddenTitle} description={t.forbiddenText} />;
  if (summary.isLoading) return <LoadingSkeleton variant="card" />;
  if (isForbidden(summary.error))
    return <EmptyState icon={Lock} title={t.forbiddenTitle} description={t.forbiddenText} />;
  if (summary.error || !summary.data)
    return (
      <ErrorState
        error={summary.error}
        title={t.loadError}
        onRetry={() => void summary.refetch()}
      />
    );
  const data = summary.data;
  return (
    <div className="space-y-6">
      <Section
        title={t.title}
        actions={
          canManage && data.items.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => setDialog({ kind: 'delivery' })}
                data-testid="delivery-register"
              >
                <Plus aria-hidden />
                {t.register}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setDialog({ kind: 'change' })}
                data-testid="change-register"
              >
                <SlidersHorizontal aria-hidden />
                {t.change}
              </Button>
            </div>
          ) : null
        }
      >
        {!data.packageVersionId && data.items.length === 0 ? (
          <EmptyState icon={PackageOpen} title={t.noPackage} description={t.noPackageText} />
        ) : data.items.length === 0 ? (
          <EmptyState icon={PackageOpen} title={t.noItems} description={t.noItemsText} />
        ) : (
          <SummaryTable
            items={data.items}
            canManage={canManage}
            onRegister={(itemId) => setDialog({ kind: 'delivery', itemId })}
          />
        )}
      </Section>
      {data.items.length > 0 || data.packageVersionId ? (
        <>
          <DeliveriesAndActs
            organizationId={organizationId}
            canManage={canManage}
            canConfirm={canConfirm}
            onConfirm={(delivery) => setDialog({ kind: 'confirm', delivery })}
            onVoid={(delivery) => setDialog({ kind: 'void', delivery })}
          />
          <ChangesTable organizationId={organizationId} />
        </>
      ) : null}
      {dialog?.kind === 'delivery' ? (
        <DeliveryDialog
          organizationId={organizationId}
          items={data.items}
          initialItemId={dialog.itemId}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'change' ? (
        <EntitlementChangeDialog
          organizationId={organizationId}
          items={data.items}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'confirm' ? (
        <ConfirmDeliveryDialog
          organizationId={organizationId}
          delivery={dialog.delivery}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'void' ? (
        <VoidDeliveryDialog
          organizationId={organizationId}
          delivery={dialog.delivery}
          onOpenChange={(o) => !o && setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function SummaryTable({
  items,
  canManage,
  onRegister,
}: {
  items: FulfillmentItemRow[];
  canManage: boolean;
  onRegister: (itemId: string) => void;
}) {
  const t = useMessages().frl.fulfillment;
  const columns = useMemo<DataTableColumn<FulfillmentItemRow>[]>(
    () => [
      {
        id: 'kind',
        header: t.cols.kind,
        cell: ({ row }) => FULFILLMENT_ITEM_KIND_LABELS[row.original.kind],
      },
      {
        id: 'name',
        header: t.cols.name,
        cell: ({ row }) => (
          <span className="block min-w-36 font-medium">
            {row.original.name}
            {row.original.fromPreviousVersion ? (
              <span className="block text-xs font-normal text-muted-foreground">
                {t.previousVersion}
              </span>
            ) : null}
          </span>
        ),
      },
      { id: 'unit', header: t.cols.unit, cell: ({ row }) => row.original.unit },
      {
        id: 'entitled',
        header: t.cols.entitled,
        cell: ({ row }) => <span className="tabular-nums">{row.original.entitled}</span>,
      },
      {
        id: 'delivered',
        header: t.cols.delivered,
        cell: ({ row }) => <span className="tabular-nums">{row.original.delivered}</span>,
      },
      {
        id: 'received',
        header: t.cols.received,
        cell: ({ row }) => <span className="tabular-nums">{row.original.received}</span>,
      },
      {
        id: 'remaining',
        header: t.cols.remaining,
        cell: ({ row }) => (
          <span className="font-semibold tabular-nums">{row.original.remaining}</span>
        ),
      },
      {
        id: 'due',
        header: t.cols.due,
        cell: ({ row }) =>
          row.original.dueDate ? (
            <span className="whitespace-nowrap">
              {formatDate(row.original.dueDate, { timeZone: 'UTC' })}
            </span>
          ) : (
            <span className="text-muted-foreground">{t.dueNone}</span>
          ),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: t.cols.actions,
              cell: ({ row }) => (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t.registerFor(row.original.name)}
                  onClick={() => onRegister(row.original.id)}
                >
                  {t.register}
                </Button>
              ),
            } satisfies DataTableColumn<FulfillmentItemRow>,
          ]
        : []),
    ],
    [t, canManage, onRegister],
  );
  return (
    <div className="space-y-2">
      <DataTable
        columns={columns}
        data={items}
        getRowId={(r) => r.id}
        emptyTitle={t.noItems}
        caption={t.caption}
      />
      <p className="text-xs text-muted-foreground">{t.deliveredHint}</p>
    </div>
  );
}

function DeliveriesAndActs({
  organizationId,
  canManage,
  canConfirm,
  onConfirm,
  onVoid,
}: {
  organizationId: string;
  canManage: boolean;
  canConfirm: boolean;
  onConfirm: (d: FulfillmentDeliveryView) => void;
  onVoid: (d: FulfillmentDeliveryView) => void;
}) {
  const all = useMessages().frl;
  const t = all.deliveries;
  const a = all.acts;
  const fg = useMessages().fg;
  const { can } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [actError, setActError] = useState<unknown>(null);
  const deliveries = useQuery({
    queryKey: fulfillmentKeys.deliveries(organizationId, page),
    queryFn: () => franchiseLaunchApi.deliveries(organizationId, { page, pageSize: 20 }),
  });
  const acts = useQuery({
    queryKey: fulfillmentKeys.acts(organizationId),
    queryFn: () => franchiseLaunchApi.acts(organizationId),
  });
  // Ключ идемпотентности на выбор передач: повтор нажатия не создаёт второй акт.
  const actKey = useRef(crypto.randomUUID());
  useEffect(() => {
    actKey.current = crypto.randomUUID();
  }, [selected]);
  const createAct = useMutation({
    mutationFn: () => franchiseLaunchApi.createAct(organizationId, selected, actKey.current),
    onSuccess: () => {
      toast.success(a.created);
      setSelected([]);
      void qc.invalidateQueries({ queryKey: fulfillmentKeys.all });
    },
    onError: (e) => setActError(e),
  });
  const download = useMutation({
    mutationFn: async (act: TransferActView) =>
      saveBlob(await franchiseLaunchApi.downloadAct(act.id), act.fileName),
    onError: (e) => setActError(e),
  });
  const toggle = useCallback(
    (id: string, on: boolean) =>
      setSelected((cur) => (on ? [...cur, id] : cur.filter((x) => x !== id))),
    [],
  );

  const deliveryColumns = useMemo<DataTableColumn<FulfillmentDeliveryView>[]>(
    () => [
      ...(canManage
        ? [
            {
              id: 'select',
              header: t.cols.select,
              cell: ({ row }) => (
                <Checkbox
                  aria-label={t.selectLabel(row.original.itemName)}
                  disabled={row.original.voided}
                  checked={selected.includes(row.original.id)}
                  onCheckedChange={(v) => toggle(row.original.id, v === true)}
                />
              ),
            } satisfies DataTableColumn<FulfillmentDeliveryView>,
          ]
        : []),
      {
        id: 'date',
        header: t.cols.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {formatDate(row.original.deliveredOn, { timeZone: 'UTC' })}
          </span>
        ),
      },
      {
        id: 'item',
        header: t.cols.item,
        cell: ({ row }) => (
          <span className="block min-w-32 font-medium">{row.original.itemName}</span>
        ),
      },
      {
        id: 'quantity',
        header: t.cols.quantity,
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.quantity} {row.original.unit}
          </span>
        ),
      },
      { id: 'sender', header: t.cols.sender, cell: ({ row }) => row.original.senderName },
      { id: 'recipient', header: t.cols.recipient, cell: ({ row }) => row.original.recipientName },
      {
        id: 'basis',
        header: t.cols.basis,
        cell: ({ row }) => <span className="block min-w-32">{row.original.basis}</span>,
      },
      {
        id: 'status',
        header: t.cols.status,
        cell: ({ row }) => {
          const d = row.original;
          return (
            <div className="space-y-1">
              {d.voided ? (
                <StatusBadge label={t.statusVoided} tone="danger" />
              ) : d.confirmed ? (
                <StatusBadge label={t.statusConfirmed} tone="success" />
              ) : (
                <StatusBadge label={t.statusPending} tone="warning" />
              )}
              {d.voided && d.voidReason ? (
                <p className="text-xs text-muted-foreground">{t.voidReason(d.voidReason)}</p>
              ) : null}
              {d.confirmed && d.confirmedAt ? (
                <p className="text-xs text-muted-foreground">
                  {t.confirmedBy(d.confirmedByName ?? '—', formatDateTime(d.confirmedAt))}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: t.cols.actions,
        cell: ({ row }) => {
          const d = row.original;
          if (d.voided || d.confirmed) return null;
          return (
            <div className="flex flex-wrap gap-1.5">
              {canConfirm ? (
                <Button
                  type="button"
                  size="sm"
                  aria-label={t.confirmFor(d.itemName)}
                  onClick={() => onConfirm(d)}
                >
                  {d.itemKind === 'DIGITAL_ACCESS' ? t.confirmActivation : t.confirm}
                </Button>
              ) : null}
              {canManage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={t.voidFor(d.itemName)}
                  onClick={() => onVoid(d)}
                >
                  {t.void}
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ],
    [t, canManage, canConfirm, selected, toggle, onConfirm, onVoid],
  );
  const actColumns = useMemo<DataTableColumn<TransferActView>[]>(
    () => [
      {
        id: 'number',
        header: a.cols.number,
        cell: ({ row }) => <span className="font-medium">{row.original.number}</span>,
      },
      {
        id: 'date',
        header: a.cols.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.createdAt)}</span>
        ),
      },
      {
        id: 'author',
        header: a.cols.author,
        cell: ({ row }) => row.original.generatedByName ?? '—',
      },
      {
        id: 'form',
        header: fg.act.version,
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-1.5">
            {row.original.isSampleForm ? <ActFormBadge sample /> : null}
            <span className="text-xs text-muted-foreground">
              {fg.act.templateVersion(row.original.templateVersion)}
            </span>
          </span>
        ),
      },
      {
        id: 'count',
        header: a.cols.deliveries,
        cell: ({ row }) => <span className="tabular-nums">{row.original.deliveryIds.length}</span>,
      },
      {
        id: 'actions',
        header: a.cols.actions,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={download.isPending}
            aria-label={a.downloadLabel(row.original.number)}
            onClick={() => {
              setActError(null);
              download.mutate(row.original);
            }}
          >
            <Download aria-hidden />
            {a.download}
          </Button>
        ),
      },
    ],
    [a, fg.act, download],
  );
  return (
    <>
      <Section title={all.fulfillment.sections.deliveries}>
        <DataTable
          columns={deliveryColumns}
          data={deliveries.data?.items}
          getRowId={(r) => r.id}
          isLoading={deliveries.isLoading}
          error={deliveries.error}
          onRetry={() => void deliveries.refetch()}
          emptyTitle={t.empty}
          caption={t.caption}
          footer={
            deliveries.data ? (
              <Pagination
                page={deliveries.data.meta.page}
                pageSize={deliveries.data.meta.pageSize}
                total={deliveries.data.meta.total}
                onPageChange={setPage}
                pageSizeOptions={[20]}
                entityLabel={t.entity}
              />
            ) : null
          }
        />
      </Section>
      <Section
        title={all.fulfillment.sections.acts}
        actions={
          canManage ? (
            <Button
              type="button"
              size="sm"
              disabled={selected.length === 0 || createAct.isPending}
              onClick={() => {
                setActError(null);
                createAct.mutate();
              }}
              data-testid="act-create"
            >
              <FilePlus2 aria-hidden />
              {createAct.isPending ? a.creating : a.create}
              {selected.length > 0 ? ` (${selected.length})` : ''}
            </Button>
          ) : null
        }
      >
        <p className="text-xs text-muted-foreground">{a.note}</p>
        {can(PERMISSIONS.FRANCHISE_FULFILLMENT_READ) ? (
          <p className="text-xs">
            <Link
              to="/settings/act-template"
              className="font-medium text-primary underline underline-offset-2"
            >
              {fg.act.linkLabel}
            </Link>
          </p>
        ) : null}
        {canManage ? (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {selected.length > 0 ? a.selected(selected.length) : a.createHint}
          </p>
        ) : null}
        <ActionError error={actError} fallback={a.failed} organizationId={organizationId} />
        <DataTable
          columns={actColumns}
          data={acts.data}
          getRowId={(r) => r.id}
          isLoading={acts.isLoading}
          error={acts.error}
          onRetry={() => void acts.refetch()}
          emptyTitle={a.empty}
          caption={a.caption}
        />
      </Section>
    </>
  );
}

function ChangesTable({ organizationId }: { organizationId: string }) {
  const all = useMessages().frl;
  const t = all.changes;
  const query = useQuery({
    queryKey: fulfillmentKeys.changes(organizationId),
    queryFn: () => franchiseLaunchApi.changes(organizationId),
  });
  const columns = useMemo<DataTableColumn<FulfillmentChangeView>[]>(
    () => [
      {
        id: 'date',
        header: t.cols.date,
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{formatDateTime(row.original.createdAt)}</span>
        ),
      },
      { id: 'item', header: t.cols.item, cell: ({ row }) => row.original.itemName },
      {
        id: 'delta',
        header: t.cols.delta,
        cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.delta}</span>,
      },
      {
        id: 'reason',
        header: t.cols.reason,
        cell: ({ row }) => <span className="block min-w-40">{row.original.reason}</span>,
      },
      { id: 'author', header: t.cols.author, cell: ({ row }) => row.original.createdByName ?? '—' },
    ],
    [t],
  );
  return (
    <Section title={all.fulfillment.sections.changes}>
      <DataTable
        columns={columns}
        data={query.data}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={t.empty}
        caption={t.caption}
      />
    </Section>
  );
}
