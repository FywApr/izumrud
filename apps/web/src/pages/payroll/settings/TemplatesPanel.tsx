import {
  KPI_LABELS,
  ROLE_LABELS,
  type MotivationTemplateVersionView,
  type MotivationTemplateView,
  type RoleCode,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { employeesApi } from '@/shared/api/employees-api';
import { payrollApi } from '@/shared/api/payroll-api';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { ReadOnlyNotice, ServerError } from './payroll-ui';
import {
  currentMonth,
  formatMonthLabel,
  formatPercentStr,
  usePayrollRights,
} from './payroll-format';
import { monthOf } from './payroll-validation';
import { TemplateCreateDialog, TemplateNewVersionDialog } from './TemplateDialogs';
import { TemplatePreview } from './TemplatePreview';

/** Версия, действующая в месяце `month` (`ГГГГ-ММ`). */
function versionFor(t: MotivationTemplateView, month: string) {
  return t.versions.find(
    (v) => monthOf(v.validFrom) <= month && (!v.validTo || monthOf(v.validTo) >= month),
  );
}

/** Шаблоны мотивации (ТЗ 2.3.13): список, создание, история версий и предпросмотр. */
export function TemplatesPanel({ organizationId }: { organizationId: string }) {
  const m = useMessages().pay;
  const t = m.templates;
  const { canManage } = usePayrollRights();
  const [params, setParams] = useSearchParams();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const openId = params.get('template');
  const list = useQuery({
    queryKey: ['payroll', 'templates', organizationId, includeArchived],
    queryFn: () => payrollApi.templates(organizationId, includeArchived),
  });
  const positions = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => employeesApi.positions(),
  });
  const positionName = (id: string | null) => positions.data?.find((p) => p.id === id)?.name ?? '—';
  const month = currentMonth();
  const selected = list.data?.find((x) => x.id === openId) ?? null;
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('template', id);
    else next.delete('template');
    setParams(next, { replace: true });
  };

  const columns = useMemo<DataTableColumn<MotivationTemplateView>[]>(
    () => [
      {
        id: 'name',
        header: t.columns.name,
        cell: ({ row }) => (
          <button
            type="button"
            className="min-w-32 break-words text-left font-medium text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={`${t.open}: ${row.original.name}`}
            onClick={() => setOpen(row.original.id)}
          >
            {row.original.name}
          </button>
        ),
      },
      {
        id: 'binding',
        header: t.columns.binding,
        cell: ({ row }) => {
          const x = row.original;
          if (x.positionId) return `${t.positionBinding}: ${positionName(x.positionId)}`;
          if (x.roleCode)
            return `${t.roleBinding}: ${ROLE_LABELS[x.roleCode as RoleCode] ?? x.roleCode}`;
          return <span className="text-muted-foreground">{t.noBinding}</span>;
        },
      },
      {
        id: 'version',
        header: t.columns.version,
        cell: ({ row }) => {
          const v = versionFor(row.original, month);
          return v ? (
            <span className="whitespace-nowrap">
              {m.templates.detail.versionNo(v.versionNo)} · {formatMonthLabel(v.validFrom)}
            </span>
          ) : (
            <span className="text-muted-foreground">{m.common.noCurrentVersion}</span>
          );
        },
      },
      {
        id: 'salary',
        header: t.columns.salary,
        cell: ({ row }) => {
          const v = versionFor(row.original, month);
          return <span className="tabular-nums">{v ? formatMoney(v.baseSalary) : '—'}</span>;
        },
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.status === 'ACTIVE' ? m.common.active : m.common.archived}
            tone={row.original.status === 'ACTIVE' ? 'success' : 'neutral'}
          />
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [m, t, month, positions.data, params],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{t.hint}</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={includeArchived}
              onCheckedChange={(c) => setIncludeArchived(c === true)}
            />
            {t.includeArchived}
          </label>
          {canManage ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden />
              {t.create}
            </Button>
          ) : null}
        </div>
      </div>
      {!canManage ? <ReadOnlyNotice /> : null}
      <DataTable
        columns={columns}
        data={list.data}
        getRowId={(r) => r.id}
        isLoading={list.isPending}
        error={list.isError ? (list.error as Error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyText}
        caption={t.title}
      />
      {createOpen ? (
        <TemplateCreateDialog
          organizationId={organizationId}
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={(created) => setOpen(created.id)}
        />
      ) : null}
      <Sheet open={Boolean(selected)} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent className="w-full overflow-y-auto data-[side=right]:sm:max-w-3xl">
          {selected ? <TemplateDetail template={selected} canManage={canManage} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function TemplateDetail({
  template,
  canManage,
}: {
  template: MotivationTemplateView;
  canManage: boolean;
}) {
  const m = useMessages().pay;
  const d = m.templates.detail;
  const queryClient = useQueryClient();
  const [name, setName] = useState(template.name);
  const [versionOpen, setVersionOpen] = useState(false);
  const month = currentMonth();
  const archived = template.status === 'ARCHIVED';
  const update = useMutation({
    mutationFn: (body: { name?: string; status?: 'ACTIVE' | 'ARCHIVED' }) =>
      payrollApi.updateTemplate(template.id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payroll', 'templates'] });
      toast.success(m.common.saved);
    },
  });
  const nameChanged = name.trim() !== '' && name.trim() !== template.name;
  return (
    <div className="space-y-4 px-4 pb-6">
      <SheetHeader className="p-0">
        <SheetTitle>{template.name}</SheetTitle>
        <SheetDescription>{d.description}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 space-y-1.5">
          <label htmlFor="tpl-name" className="text-sm font-medium">
            {d.rename}
          </label>
          <Input
            id="tpl-name"
            value={name}
            maxLength={255}
            disabled={!canManage}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {canManage ? (
          <>
            <Button
              variant="outline"
              disabled={!nameChanged || update.isPending}
              onClick={() => update.mutate({ name: name.trim() })}
            >
              {m.common.save}
            </Button>
            <Button
              variant="outline"
              disabled={update.isPending}
              onClick={() => update.mutate({ status: archived ? 'ACTIVE' : 'ARCHIVED' })}
            >
              {archived ? d.restore : d.archive}
            </Button>
          </>
        ) : null}
      </div>
      {update.isError ? <ServerError error={update.error} /> : null}
      <section aria-labelledby="versions-title" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="versions-title" className="text-sm font-semibold">
            {d.versions}
          </h3>
          {canManage && !archived ? (
            <Button size="sm" onClick={() => setVersionOpen(true)}>
              <Plus aria-hidden />
              {d.newVersion}
            </Button>
          ) : null}
        </div>
        {archived ? <p className="text-sm text-muted-foreground">{d.archivedNote}</p> : null}
        <ol className="space-y-2" data-testid="version-history">
          {template.versions.map((v) => (
            <VersionItem key={v.id} version={v} month={month} />
          ))}
        </ol>
      </section>
      <TemplatePreview template={template} />
      {versionOpen ? (
        <TemplateNewVersionDialog
          template={template}
          open={versionOpen}
          onOpenChange={setVersionOpen}
        />
      ) : null}
    </div>
  );
}

function VersionItem({
  version: v,
  month,
}: {
  version: MotivationTemplateVersionView;
  month: string;
}) {
  const m = useMessages().pay;
  const d = m.templates.detail;
  const t = m.templates.version;
  const from = monthOf(v.validFrom);
  const to = v.validTo ? monthOf(v.validTo) : null;
  const state = from > month ? 'future' : to && to < month ? 'past' : 'current';
  return (
    <li className="rounded-lg border">
      <details open={state === 'current'}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <span className="font-medium">{d.versionNo(v.versionNo)}</span>
          <span>
            {formatMonthLabel(v.validFrom)}
            {v.validTo ? ` — ${formatMonthLabel(v.validTo)}` : ` — ${m.common.openEnded}`}
          </span>
          <StatusBadge
            label={state === 'current' ? d.current : state === 'future' ? d.future : d.past}
            tone={state === 'current' ? 'success' : state === 'future' ? 'info' : 'neutral'}
          />
        </summary>
        <div className="space-y-3 border-t px-3 py-3">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <Row label={t.baseSalary} value={formatMoney(v.baseSalary)} />
            <Row label={t.plannedHours} value={v.plannedWorkHours ?? '—'} />
            <Row label={t.percentBonus} value={formatPercentStr(v.percentBonusRate)} />
            <Row
              label={t.voucherBonus}
              value={
                <span className="inline-flex flex-wrap items-center gap-2">
                  {formatMoney(v.voucherChildBonus)}
                  <StatusBadge label={t.voucherNotApproved} tone="warning" />
                </span>
              }
            />
            {v.reason ? <Row label={m.common.reason} value={v.reason} /> : null}
          </dl>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead>KPI</TableHead>
                  <TableHead>{t.kpiEnabled}</TableHead>
                  <TableHead className="text-right">{t.kpiPlan}</TableHead>
                  <TableHead className="text-right">{t.kpiWeight}</TableHead>
                  <TableHead className="text-right">{t.kpiFund}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.kpi.map((k) => (
                  <TableRow key={k.kpi} className={k.enabled ? '' : 'text-muted-foreground'}>
                    <TableCell>{KPI_LABELS[k.kpi]}</TableCell>
                    <TableCell>{k.enabled ? m.common.yes : t.kpiDisabledRow}</TableCell>
                    <TableCell className="text-right tabular-nums">{k.plan}</TableCell>
                    <TableCell className="text-right tabular-nums">{k.weightPercent}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(k.fund)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      </details>
    </li>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
