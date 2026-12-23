import { CHECKLIST_PURPOSES, PERMISSIONS, type ChecklistPurpose } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DataTable, type DataTableColumn } from '@/components/common/DataTable';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { checklistsApi, type TemplateListItem } from '@/shared/api/checklists-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { checklistKeys } from './checklist-utils';
import { CreateTemplateDialog } from './CreateTemplateDialog';
import { ALL_VALUE, type ListFilters } from './list-filters';

/** Реестр шаблонов чек-листов и аудитов (ТЗ 2.5.8): сетевые и своей области, фильтры, архив. */
export function TemplatesTab({ filters }: { filters: ListFilters }) {
  const m = useMessages().cl;
  const t = m.templates;
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const q = filters.get('q');
  const purpose = filters.get('purpose');
  const archived = filters.get('archived') === '1';
  const { page, pageSize } = filters;
  const query = useQuery({
    queryKey: [...checklistKeys.templates, { q, purpose, archived, page, pageSize }],
    queryFn: () =>
      checklistsApi.listTemplates({
        q: q || undefined,
        purpose: (purpose || undefined) as ChecklistPurpose | undefined,
        archived,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const filtersActive = Boolean(purpose || archived || q);
  const resetFilters = () => filters.set({ q: undefined, purpose: undefined, archived: undefined });

  const columns = useMemo<DataTableColumn<TemplateListItem>[]>(
    () => [
      {
        id: 'title',
        header: t.columns.title,
        cell: ({ row }) => (
          <Link
            to={`/checklists/templates/${row.original.id}`}
            className="font-semibold break-words hover:text-primary hover:underline"
          >
            {row.original.title || t.untitled}
          </Link>
        ),
      },
      {
        id: 'purpose',
        header: t.columns.purpose,
        cell: ({ row }) => m.purposes[row.original.purpose],
      },
      {
        id: 'owner',
        header: t.columns.owner,
        cell: ({ row }) => (row.original.organizationId ? t.ownerOrg : t.ownerNetwork),
      },
      {
        id: 'standard',
        header: t.columns.standard,
        cell: ({ row }) => row.original.standard?.code ?? '—',
      },
      {
        id: 'version',
        header: t.columns.version,
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-1.5">
            {row.original.publishedVersion !== null ? (
              <span className="tabular-nums">v{row.original.publishedVersion}</span>
            ) : (
              <span className="text-muted-foreground">{t.notPublished}</span>
            )}
            {row.original.hasDraft ? <StatusBadge label={t.draft} tone="warning" /> : null}
          </span>
        ),
      },
      {
        id: 'assignments',
        header: t.columns.assignments,
        cell: ({ row }) =>
          row.original.purpose === 'GENERAL' ? (
            <span className="tabular-nums">{row.original.activeAssignments}</span>
          ) : (
            '—'
          ),
      },
      {
        id: 'status',
        header: t.columns.status,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.archived ? t.archived : t.active}
            tone={row.original.archived ? 'neutral' : 'success'}
          />
        ),
      },
    ],
    [m, t],
  );

  return (
    <div className="space-y-4">
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput
            className="flex-1"
            value={q}
            onChange={(v) => filters.set({ q: v })}
            placeholder={t.search}
            label={t.search}
          />
          {can(PERMISSIONS.CHECKLISTS_TEMPLATES_MANAGE) ? (
            <Button onClick={() => setCreating(true)} data-testid="template-create">
              <Plus aria-hidden />
              {t.create}
            </Button>
          ) : null}
        </div>
        <FilterBar hasActiveFilters={filtersActive} onReset={resetFilters}>
          <FilterSelect
            label={t.columns.purpose}
            value={purpose || ALL_VALUE}
            onChange={(v) => filters.set({ purpose: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...CHECKLIST_PURPOSES.map((p) => ({ value: p, label: m.purposes[p] })),
            ]}
          />
          <FilterSelect
            label={t.columns.status}
            value={archived ? '1' : '0'}
            onChange={(v) => filters.set({ archived: v === '1' ? '1' : undefined })}
            options={[
              { value: '0', label: t.active },
              { value: '1', label: t.archived },
            ]}
          />
        </FilterBar>
      </section>
      <DataTable
        columns={columns}
        data={query.data?.items}
        getRowId={(r) => r.id}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => void query.refetch()}
        emptyTitle={filtersActive ? t.emptyFiltered : t.empty}
        emptyDescription={
          filtersActive ? (
            <span className="flex flex-col items-center gap-3">
              <span>{t.emptyFilteredHint}</span>
              <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                {t.resetFilters}
              </Button>
            </span>
          ) : (
            t.emptyHint
          )
        }
        caption={m.tabs.templates}
        columnClassName={{
          owner: 'hidden md:table-cell',
          standard: 'hidden lg:table-cell',
          assignments: 'hidden lg:table-cell',
        }}
        footer={
          query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => filters.set({ page: String(p) })}
              onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: undefined })}
              entityLabel={t.entity}
            />
          ) : null
        }
      />
      {creating ? <CreateTemplateDialog onOpenChange={setCreating} /> : null}
    </div>
  );
}
