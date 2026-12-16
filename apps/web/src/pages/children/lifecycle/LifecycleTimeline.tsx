import type { ChildLifecycleView } from '@izumrud/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowDownUp, EyeOff, History } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { lifecycleApi } from '@/shared/api/lifecycle-api';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { LifecycleEventItem } from './LifecycleEventItem';
import {
  FILTER_GROUP_KEYS,
  fill,
  groupByMonth,
  mergePages,
  parseGroups,
  typesForGroups,
  visibleGroups,
  type FilterGroup,
} from './lifecycle-utils';

export const LIFECYCLE_PAGE_SIZE = 50;

/** Подсказка о скрытых по правам типах событий (сервер отдаёт `hiddenTypes`). */
export function HiddenTypesNote({
  hiddenTypes,
}: {
  hiddenTypes: ChildLifecycleView['hiddenTypes'];
}) {
  const m = useMessages().lc;
  if (hiddenTypes.length === 0) return null;
  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground"
      data-testid="lifecycle-hidden-note"
    >
      <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <strong className="font-medium text-foreground">{m.timeline.hiddenNote}.</strong>{' '}
        {fill(m.timeline.hiddenTypes, {
          types: hiddenTypes.map((t) => m.events[t].toLowerCase()).join(', '),
        })}
      </span>
    </p>
  );
}

function Summary({ view }: { view: ChildLifecycleView }) {
  const t = useMessages().lc.timeline;
  const s = view.summary;
  const items: [string, string][] = [];
  if (s.firstTrialAt) items.push([t.firstTrial, formatDateTime(s.firstTrialAt)]);
  if (s.firstServiceOn)
    items.push([t.firstService, formatDate(s.firstServiceOn, { timeZone: 'UTC' })]);
  if (s.lastExpelledOn)
    items.push([t.lastExpelled, formatDate(s.lastExpelledOn, { timeZone: 'UTC' })]);
  if (s.returnsCount > 0) items.push([t.returns, String(s.returnsCount)]);
  if (s.currentDebt !== null) items.push([t.currentDebt, formatMoney(s.currentDebt)]);
  if (items.length === 0) return null;
  return (
    <dl
      aria-label={t.summary}
      className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/30 p-3 text-sm sm:grid-cols-3 lg:grid-cols-5"
    >
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Лента жизненного цикла ребёнка (ТЗ 2.4.1): события из журналов модулей, сгруппированные по месяцам.
 * Фильтр по группам типов и порядок — в URL (`lcTypes`, `lcOrder`); «Показать ещё» догружает страницы.
 */
export function LifecycleTimeline({ childId }: { childId: string }) {
  const m = useMessages().lc;
  const t = m.timeline;
  const [params, setParams] = useSearchParams();
  const order: 'asc' | 'desc' = params.get('lcOrder') === 'asc' ? 'asc' : 'desc';
  const groups = parseGroups(params.get('lcTypes'));

  const setParam = (key: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const toggleGroup = (g: FilterGroup) => {
    const next = groups.includes(g) ? groups.filter((x) => x !== g) : [...groups, g];
    setParam('lcTypes', FILTER_GROUP_KEYS.filter((k) => next.includes(k)).join(',') || null);
  };

  const query = useInfiniteQuery<ChildLifecycleView, ApiError>({
    queryKey: ['children', childId, 'lifecycle', { order, groups }],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      lifecycleApi.timeline(childId, {
        page: pageParam as number,
        pageSize: LIFECYCLE_PAGE_SIZE,
        order,
        types: groups.length ? typesForGroups(groups) : undefined,
      }),
    getNextPageParam: (last) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
  });

  const first = query.data?.pages[0];
  const hiddenTypes = first?.hiddenTypes ?? [];
  const events = mergePages(query.data?.pages ?? []);
  const total = query.data?.pages[query.data.pages.length - 1]?.meta.total ?? 0;
  const chips = visibleGroups(hiddenTypes);
  // Ошибка догрузки «Показать ещё» не скрывает уже загруженные события.
  const loadError = query.isError && !query.isFetchNextPageError ? query.error : null;
  const fetchMore = () => void query.fetchNextPage();

  return (
    <section className="surface space-y-4 p-4 sm:p-5" aria-labelledby="lifecycle-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="lifecycle-title" className="flex items-center gap-2 text-base font-semibold">
            <History className="size-4.5 text-primary" aria-hidden />
            {t.title}
          </h3>
          <p className="text-sm text-muted-foreground">{t.description}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setParam('lcOrder', order === 'desc' ? 'asc' : null)}
          aria-label={`${t.order}: ${order === 'desc' ? t.orderDesc : t.orderAsc}`}
        >
          <ArrowDownUp aria-hidden />
          {order === 'desc' ? t.orderDesc : t.orderAsc}
        </Button>
      </header>

      <div role="group" aria-label={t.filters} className="flex flex-wrap gap-2">
        <FilterChip
          pressed={groups.length === 0}
          onClick={() => setParam('lcTypes', null)}
          label={t.allTypes}
        />
        {chips.map((g) => (
          <FilterChip
            key={g}
            pressed={groups.includes(g)}
            onClick={() => toggleGroup(g)}
            label={m.filterGroups[g]}
          />
        ))}
      </div>

      {first ? <HiddenTypesNote hiddenTypes={hiddenTypes} /> : null}
      {first ? <Summary view={first} /> : null}

      {query.isLoading ? (
        <LoadingSkeleton variant="table" rows={6} />
      ) : loadError ? (
        <ErrorState
          variant={loadError.status === 403 ? 'forbidden' : 'error'}
          title={loadError.status === 403 ? t.noAccess : t.loadError}
          description={toApiError(loadError).message}
          requestId={loadError.requestId}
          onRetry={loadError.status === 403 ? undefined : () => void query.refetch()}
        />
      ) : events.length === 0 ? (
        groups.length > 0 ? (
          <EmptyState
            title={t.emptyFiltered}
            description={t.emptyFilteredHint}
            action={
              <Button variant="outline" size="sm" onClick={() => setParam('lcTypes', null)}>
                {t.resetFilter}
              </Button>
            }
          />
        ) : (
          <EmptyState title={t.empty} />
        )
      ) : (
        <>
          <div className="space-y-5" data-testid="lifecycle-timeline">
            {groupByMonth(events, order).map((g) => (
              <section key={g.key} aria-labelledby={`lc-month-${g.key}`}>
                <h4
                  id={`lc-month-${g.key}`}
                  className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
                  data-testid="lifecycle-month"
                >
                  {g.label}
                </h4>
                <ol className="relative before:absolute before:top-2 before:bottom-2 before:left-[17px] before:w-px before:bg-border">
                  {g.items.map((e) => (
                    <LifecycleEventItem key={e.id} childId={childId} event={e} />
                  ))}
                </ol>
              </section>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {fill(t.shown, { n: events.length, total })}
            </p>
            {query.hasNextPage ? (
              <Button
                variant="outline"
                size="sm"
                disabled={query.isFetchingNextPage}
                onClick={fetchMore}
              >
                {t.showMore}
              </Button>
            ) : null}
          </div>
          {query.isFetchNextPageError ? (
            <ErrorState title={t.loadError} onRetry={fetchMore} className="mt-2" />
          ) : null}
        </>
      )}
    </section>
  );
}

function FilterChip({
  pressed,
  onClick,
  label,
}: {
  pressed: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center rounded-full border px-3 text-sm transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        pressed
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-card text-foreground hover:bg-muted',
      )}
    >
      {label}
    </button>
  );
}
