import {
  LIBRARY_AUDIENCES,
  LIBRARY_AUDIENCE_LABELS,
  LIBRARY_MATERIAL_KINDS,
  LIBRARY_MATERIAL_KIND_LABELS,
  PERMISSIONS,
  type LibraryAudience,
  type LibraryMaterialKind,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FolderTree, Plus } from 'lucide-react';
import { useState } from 'react';
import { CategoriesDialog } from '@/components/library/CategoriesDialog';
import { libraryKeys } from '@/components/library/library-utils';
import { MaterialCard } from '@/components/library/MaterialCard';
import { MaterialFormDialog } from '@/components/library/MaterialFormDialog';
import { useUrlFilters, ALL_VALUE } from '@/components/checklists/list-filters';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterBar } from '@/components/common/FilterBar';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { Pagination } from '@/components/common/Pagination';
import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';
import { libraryApi } from '@/shared/api/library-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

/**
 * «Библиотека» (ТЗ 2.5.6, 2.5.12): поиск и фильтры по виду, разделу и аудитории. Фильтры хранятся в адресе.
 * Что видно пользователю, определяет сервер (область данных и аудитория); кнопки управления — только удобство.
 */
export function LibraryPage() {
  const t = useMessages().lib;
  const { can } = useAuth();
  const manage = can(PERMISSIONS.LIBRARY_MANAGE);
  const filters = useUrlFilters();
  const [creating, setCreating] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const q = filters.get('q');
  const kind = filters.get('kind');
  const categoryId = filters.get('section');
  const audience = filters.get('audience');
  const scope = filters.get('scope');
  const archived = filters.get('archived') === '1';
  const { page, pageSize } = filters;

  const categories = useQuery({
    queryKey: libraryKeys.categories,
    queryFn: () => libraryApi.listCategories(),
    staleTime: 30_000,
  });
  const query = useQuery({
    queryKey: [
      ...libraryKeys.materials,
      { q, kind, categoryId, audience, scope, archived, page, pageSize },
    ],
    queryFn: () =>
      libraryApi.listMaterials({
        q: q || undefined,
        kind: (kind || undefined) as LibraryMaterialKind | undefined,
        categoryId: categoryId || undefined,
        audience: (audience || undefined) as LibraryAudience | undefined,
        scope: (scope || undefined) as 'NETWORK' | 'ORGANIZATION' | undefined,
        archived: archived || undefined,
        page,
        pageSize,
      }),
    placeholderData: keepPreviousData,
  });
  const hasFilters = Boolean(q || kind || categoryId || audience || scope || archived);
  const items = query.data?.items ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.subtitle}
        actions={
          manage ? (
            <>
              <Button type="button" variant="outline" onClick={() => setSectionsOpen(true)}>
                <FolderTree aria-hidden />
                {t.sections}
              </Button>
              <Button type="button" onClick={() => setCreating(true)} data-testid="material-create">
                <Plus aria-hidden />
                {t.create}
              </Button>
            </>
          ) : null
        }
      />
      <section className="surface space-y-3 p-4" aria-label={t.filters}>
        <SearchInput
          value={q}
          onChange={(v) => filters.set({ q: v })}
          placeholder={t.search}
          label={t.search}
        />
        <FilterBar
          hasActiveFilters={hasFilters}
          onReset={() =>
            filters.set({
              q: undefined,
              kind: undefined,
              section: undefined,
              audience: undefined,
              scope: undefined,
              archived: undefined,
            })
          }
        >
          <FilterSelect
            label={t.kind}
            value={kind || ALL_VALUE}
            onChange={(v) => filters.set({ kind: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...LIBRARY_MATERIAL_KINDS.map((k) => ({
                value: k,
                label: LIBRARY_MATERIAL_KIND_LABELS[k],
              })),
            ]}
          />
          <FilterSelect
            label={t.section}
            value={categoryId || ALL_VALUE}
            onChange={(v) => filters.set({ section: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.title })),
            ]}
          />
          <FilterSelect
            label={t.audience}
            value={audience || ALL_VALUE}
            onChange={(v) => filters.set({ audience: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              ...LIBRARY_AUDIENCES.map((a) => ({ value: a, label: LIBRARY_AUDIENCE_LABELS[a] })),
            ]}
          />
          <FilterSelect
            label={t.scopeLabel}
            value={scope || ALL_VALUE}
            onChange={(v) => filters.set({ scope: v })}
            options={[
              { value: ALL_VALUE, label: t.all },
              { value: 'NETWORK', label: t.scopeNetwork },
              { value: 'ORGANIZATION', label: t.scopeOrganization },
            ]}
          />
          {manage ? (
            <FilterSelect
              label={t.statusLabel}
              value={archived ? '1' : '0'}
              onChange={(v) => filters.set({ archived: v === '1' ? '1' : undefined })}
              options={[
                { value: '0', label: t.active },
                { value: '1', label: t.archivedList },
              ]}
            />
          ) : null}
        </FilterBar>
      </section>

      {query.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : query.isError ? (
        <ErrorState title={t.loadError} error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={hasFilters ? t.emptyFiltered : t.empty}
          description={hasFilters ? undefined : t.emptyHint}
        />
      ) : (
        <>
          <ul
            aria-label={t.cardsLabel}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
            data-testid="material-list"
          >
            {items.map((m) => (
              <MaterialCard key={m.id} material={m} />
            ))}
          </ul>
          {query.data ? (
            <Pagination
              page={query.data.meta.page}
              pageSize={query.data.meta.pageSize}
              total={query.data.meta.total}
              onPageChange={(p) => filters.set({ page: String(p) })}
              onPageSizeChange={(s) => filters.set({ pageSize: String(s), page: undefined })}
              entityLabel={t.entity}
            />
          ) : null}
        </>
      )}
      {creating ? <MaterialFormDialog onOpenChange={setCreating} /> : null}
      {sectionsOpen ? <CategoriesDialog onOpenChange={setSectionsOpen} /> : null}
    </div>
  );
}
