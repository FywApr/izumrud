import {
  KPI_LABELS,
  PAY_TYPES,
  PAY_TYPE_LABELS,
  type PayType,
  type PayrollStatementListItem,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { useMemo } from 'react';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Money } from '@/components/finance/finance-ui';
import { Button } from '@/components/ui/button';
import { employeesApi } from '@/shared/api/employees-api';
import { toApiError } from '@/shared/api/errors';
import { payrollCalcApi } from '@/shared/api/payroll-calc-api';
import { useMessages } from '@/shared/i18n';
import { statementsQuery } from '../reports/export-utils';
import { LineStatusBadge, PayoutStatusBadge } from './accruals-ui';
import { PAGE_SIZES, showsDebts } from './accruals-utils';

const ALL = '__all__';

/** Десятичная строка сервера без хвостовых нулей (только форматирование строки, без арифметики). */
function decimalText(v: string | null): string {
  if (v === null) return '—';
  return v.includes('.') ? v.replace(/\.?0+$/, '') : v;
}

export interface TableFilters {
  q: string;
  branch: string;
  dept: string;
  pos: string;
  payType: string;
  status: string;
  page: number;
  pageSize: number;
}

/**
 * Закреплённые колонки: «Сотрудник» слева и «Действия» справа остаются видны при горизонтальной
 * прокрутке широкой таблицы. Фон непрозрачный, чтобы прокручиваемые ячейки не просвечивали.
 */
const STICKY_COLUMNS: Partial<Record<string, string>> = {
  employee:
    'sticky left-0 z-10 bg-card shadow-[inset_-1px_0_0_var(--color-border)] [thead_&]:bg-muted',
  actions:
    'sticky right-0 z-10 bg-card shadow-[inset_1px_0_0_var(--color-border)] [thead_&]:bg-muted',
};

/** Ведомости периода (ТЗ 2.3.16): фильтры и поиск на сервере, пагинация, колонки зависят от типа оплаты. */
export function StatementsTable({
  organizationId,
  month,
  hasRun,
  branches,
  filters,
  onChange,
  onReset,
  onOpen,
}: {
  organizationId: string;
  month: string;
  hasRun: boolean;
  branches: { id: string; name: string }[];
  filters: TableFilters;
  onChange: (patch: Partial<Record<keyof TableFilters, string>>) => void;
  onReset: () => void;
  onOpen: (id: string) => void;
}) {
  const m = useMessages().pay.acc;
  const t = m.table;
  const f = m.filters;
  const payType = (PAY_TYPES as readonly string[]).includes(filters.payType)
    ? (filters.payType as PayType)
    : undefined;
  const status =
    filters.status === 'UNRESOLVED' || filters.status === 'OK' ? filters.status : undefined;
  // Тот же запрос использует Excel-выгрузка (export-utils): список и файл совпадают по фильтрам.
  const query = statementsQuery(organizationId, filters);
  const list = useQuery({
    queryKey: ['payroll-calc', 'statements', month, query, filters.page, filters.pageSize],
    queryFn: () =>
      payrollCalcApi.statements(month, {
        ...query,
        page: filters.page,
        pageSize: filters.pageSize,
      }),
    placeholderData: keepPreviousData,
    enabled: hasRun,
  });
  const departments = useQuery({
    queryKey: ['departments', 'all'],
    queryFn: () => employeesApi.departments(),
  });
  const positions = useQuery({
    queryKey: ['positions', 'all'],
    queryFn: () => employeesApi.positions(),
  });
  // Колонки долгов и «если все оплатят» не относятся к фиксированной оплате (ТЗ 2.3.11).
  const fixedOnly = payType === 'FIXED';
  // KPI — только у сдельной оплаты (PIECE_KPI); при фильтре по другому типу колонка не нужна.
  const showKpi = !payType || payType === 'PIECE_KPI';
  const blocks = m.panel.blocks;

  const columns = useMemo<DataTableColumn<PayrollStatementListItem>[]>(() => {
    const cols: DataTableColumn<PayrollStatementListItem>[] = [
      {
        id: 'employee',
        header: t.employee,
        cell: ({ row }) => (
          <div className="min-w-40">
            <div className="break-words font-medium">{row.original.employeeName}</div>
            <div className="text-xs text-muted-foreground">№ {row.original.personnelNumber}</div>
          </div>
        ),
      },
      {
        id: 'position',
        header: t.position,
        cell: ({ row }) => row.original.positionName ?? t.notApplicable,
      },
      {
        id: 'unit',
        header: t.unit,
        cell: ({ row }) => (
          <div className="min-w-32">
            <div>{row.original.departmentName ?? t.notApplicable}</div>
            <div className="text-xs text-muted-foreground">
              {row.original.branchName ?? t.notApplicable}
            </div>
          </div>
        ),
      },
      {
        id: 'payType',
        header: t.payType,
        cell: ({ row }) =>
          row.original.payType ? PAY_TYPE_LABELS[row.original.payType] : t.noPayType,
      },
      {
        // Группы тренера в месяце (ТЗ 2.3.16); null — не тренер.
        id: 'groups',
        header: t.groups,
        cell: ({ row }) =>
          row.original.groups?.length ? (
            <div className="min-w-28 break-words text-xs">
              {row.original.groups.map((g) => g.name).join(', ')}
            </div>
          ) : (
            t.notApplicable
          ),
      },
    ];
    if (!fixedOnly)
      cols.push({
        id: 'actualBasis',
        header: t.actualBasis,
        cell: ({ row }) =>
          showsDebts(row.original.payType) ? <Money value={row.original.actualBasis} /> : t.hidden,
      });
    cols.push(
      {
        id: 'accrued',
        header: t.accrued,
        cell: ({ row }) => <Money value={row.original.accrued} />,
      },
      { id: 'net', header: t.net, cell: ({ row }) => <Money value={row.original.net} strong /> },
    );
    if (!fixedOnly)
      cols.push(
        {
          id: 'expected',
          header: t.expected,
          cell: ({ row }) =>
            showsDebts(row.original.payType) ? (
              <Money value={row.original.expectedIfAllPaid} />
            ) : (
              t.hidden
            ),
        },
        {
          id: 'difference',
          header: t.difference,
          cell: ({ row }) =>
            showsDebts(row.original.payType) ? (
              <Money value={row.original.difference} strong />
            ) : (
              t.hidden
            ),
        },
        {
          // «Долг учеников» — значение снимка ведомости с сервера; без payroll.read — null.
          id: 'studentDebt',
          header: t.studentDebt,
          cell: ({ row }) =>
            showsDebts(row.original.payType) && row.original.studentDebt !== null ? (
              <Money value={row.original.studentDebt} />
            ) : (
              t.notApplicable
            ),
        },
        {
          id: 'byLessonKind',
          header: t.byLessonKind,
          cell: ({ row }) => {
            const items = showsDebts(row.original.payType) ? row.original.byLessonKind : null;
            if (!items?.length) return t.notApplicable;
            return (
              <ul className="min-w-44 space-y-0.5 text-xs">
                {items.map((k) => (
                  <li key={k.kind} className="flex justify-between gap-2">
                    <span className="text-muted-foreground">{blocks[k.kind] ?? k.kind}</span>
                    <Money value={k.amount} />
                  </li>
                ))}
              </ul>
            );
          },
        },
      );
    if (showKpi)
      cols.push({
        id: 'kpi',
        header: t.kpi,
        cell: ({ row }) => {
          const items = row.original.kpi;
          if (!items?.length) return t.notApplicable;
          return (
            <ul className="min-w-52 space-y-1 text-xs">
              {items.map((k) => (
                <li key={k.kind}>
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{KPI_LABELS[k.kind] ?? k.kind}</span>
                    <Money value={k.amount} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-muted-foreground">
                    {t.kpiPlanFact(decimalText(k.plan), decimalText(k.fact))}
                    {k.status !== 'OK' ? <LineStatusBadge status={k.status} /> : null}
                  </div>
                </li>
              ))}
            </ul>
          );
        },
      });
    cols.push(
      {
        id: 'state',
        header: t.state,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            {row.original.unresolvedCount > 0 ? (
              <StatusBadge label={t.unresolved(row.original.unresolvedCount)} tone="danger" />
            ) : (
              <StatusBadge label={t.resolved} tone="success" />
            )}
            {row.original.hasComment ? (
              <MessageSquare
                className="size-4 text-muted-foreground"
                role="img"
                aria-label={t.hasComment}
              />
            ) : null}
          </div>
        ),
      },
      {
        id: 'payout',
        header: t.payout,
        // Статус выплаты — производный от выплат (B9); до утверждения периода сервер возвращает null.
        cell: ({ row }) => {
          const ps = row.original.payoutStatus ?? null;
          return ps ? (
            <PayoutStatusBadge status={ps} />
          ) : (
            <span title={t.payoutPending} className="text-muted-foreground">
              {t.notApplicable}
              <span className="sr-only">{t.payoutPending}</span>
            </span>
          );
        },
      },
      {
        id: 'actions',
        header: t.actions,
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="outline"
            aria-label={t.openFor(row.original.employeeName)}
            onClick={() => onOpen(row.original.id)}
          >
            {t.open}
          </Button>
        ),
      },
    );
    return cols;
  }, [t, fixedOnly, showKpi, blocks, onOpen]);

  if (!hasRun) return <EmptyState title={t.empty} description={t.needRun} />;

  const hasFilters = Boolean(
    filters.q || filters.branch || filters.dept || filters.pos || payType || status,
  );
  return (
    <div className="space-y-3">
      <FilterBar onReset={onReset} hasActiveFilters={hasFilters}>
        <SearchInput
          value={filters.q}
          onChange={(v) => onChange({ q: v })}
          label={f.search}
          placeholder={f.searchPlaceholder}
        />
        <FilterSelect
          label={f.branch}
          value={filters.branch || ALL}
          onChange={(v) => onChange({ branch: v })}
          options={[
            { value: ALL, label: f.allBranches },
            ...branches.map((b) => ({ value: b.id, label: b.name })),
          ]}
        />
        <FilterSelect
          label={f.department}
          value={filters.dept || ALL}
          onChange={(v) => onChange({ dept: v })}
          options={[
            { value: ALL, label: f.allDepartments },
            ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
          ]}
        />
        <FilterSelect
          label={f.position}
          value={filters.pos || ALL}
          onChange={(v) => onChange({ pos: v })}
          options={[
            { value: ALL, label: f.allPositions },
            ...(positions.data ?? []).map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
        <FilterSelect
          label={f.payType}
          value={payType ?? ALL}
          onChange={(v) => onChange({ payType: v })}
          options={[
            { value: ALL, label: f.allPayTypes },
            ...PAY_TYPES.map((p) => ({ value: p, label: PAY_TYPE_LABELS[p] })),
          ]}
        />
        <FilterSelect
          label={f.status}
          value={status ?? ALL}
          onChange={(v) => onChange({ status: v })}
          options={[
            { value: ALL, label: f.allStatuses },
            { value: 'UNRESOLVED', label: f.unresolved },
            { value: 'OK', label: f.ok },
          ]}
        />
      </FilterBar>
      <DataTable
        columns={columns}
        data={list.data?.items}
        getRowId={(r) => r.id}
        isLoading={list.isPending}
        error={list.isError ? toApiError(list.error) : null}
        onRetry={() => void list.refetch()}
        emptyTitle={t.empty}
        emptyDescription={t.emptyHint}
        caption={t.caption}
        columnClassName={STICKY_COLUMNS}
        footer={
          list.data ? (
            <Pagination
              page={filters.page}
              pageSize={filters.pageSize}
              total={list.data.meta.total}
              entityLabel={t.entity}
              pageSizeOptions={PAGE_SIZES}
              onPageChange={(p) => onChange({ page: String(p) })}
              onPageSizeChange={(n) => onChange({ pageSize: String(n) })}
            />
          ) : undefined
        }
      />
    </div>
  );
}
