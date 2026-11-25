import {
  PERMISSIONS,
  PRICE_SCOPE_LABELS,
  TARIFF_CATEGORIES,
  TARIFF_CATEGORY_LABELS,
  TRAINING_LEVEL_LABELS,
  type TariffCategory,
  type TariffListItem,
} from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { Database, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TariffCategoryBadge } from '@/components/enrollments/badges';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { tariffsApi } from '@/shared/api/enrollments-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatMoney } from '@/shared/lib/format';
import { CoachCategoriesSection } from './CoachCategoriesSection';
import { TariffFormDialog } from './TariffFormDialog';

function lessons(t: TariffListItem, m: ReturnType<typeof useMessages>['en']) {
  const parts = [
    t.lessonsPerWeek ? m.common.perWeek(t.lessonsPerWeek) : null,
    t.lessonsPerMonth ? m.tariffs.perMonth(t.lessonsPerMonth) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '—';
}

/** Справочник тарифов (ТЗ 2.2.1, макет «Тарифы»). */
export function TariffsPage() {
  const m = useMessages().en;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const category = (params.get('category') as TariffCategory | null) ?? undefined;
  const [archived, setArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const tariffs = useQuery({
    queryKey: ['tariffs', 'list', category ?? 'all', archived],
    queryFn: () => tariffsApi.list({ category, includeArchived: archived }),
  });
  const canManage = can(PERMISSIONS.TARIFFS_MANAGE);
  const chip = (value: TariffCategory | undefined, label: string) => (
    <button
      key={value ?? 'all'}
      type="button"
      aria-pressed={category === value}
      onClick={() => setParams(value ? { category: value } : {}, { replace: true })}
      className={cn(
        'h-10 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors',
        category === value
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-card hover:border-primary/50',
      )}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={m.tariffs.title}
        description={m.tariffs.subtitle}
        actions={
          <div className="flex flex-wrap gap-2">
            {can(PERMISSIONS.SERVICES_ENROLL) ? (
              <Button asChild variant="outline">
                <Link to="/enrollments/new">{m.section.enroll}</Link>
              </Button>
            ) : null}
            {canManage ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden />
                {m.tariffs.add}
              </Button>
            ) : null}
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {chip(undefined, m.tariffs.all)}
        {TARIFF_CATEGORIES.map((c) => chip(c, TARIFF_CATEGORY_LABELS[c]))}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={archived} onCheckedChange={(v) => setArchived(v === true)} />
          {m.tariffs.showArchived}
        </label>
      </div>

      {tariffs.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : tariffs.error ? (
        <ErrorState onRetry={() => void tariffs.refetch()} />
      ) : (tariffs.data ?? []).length === 0 ? (
        <EmptyState title={m.tariffs.empty} />
      ) : (
        <div className="surface overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
              <tr>
                {[
                  m.tariffs.columns.name,
                  m.tariffs.columns.category,
                  m.tariffs.columns.lessons,
                  m.tariffs.columns.level,
                  m.tariffs.columns.duration,
                  m.tariffs.columns.validity,
                  m.tariffs.columns.price,
                  m.tariffs.columns.territory,
                  m.tariffs.columns.status,
                ].map((h) => (
                  <th key={h} scope="col" className="h-11 px-3 font-medium first:pl-5 last:pr-5">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(tariffs.data ?? []).map((t) => (
                <tr key={t.id} className="border-t border-border/60 hover:bg-accent/30">
                  <td className="py-3 pr-3 pl-5">
                    <Link
                      to={`/enrollments/tariffs/${t.id}`}
                      className="font-semibold hover:text-primary hover:underline"
                    >
                      {t.name}
                    </Link>
                    {t.direction ? (
                      <span className="block text-xs text-muted-foreground">
                        {t.direction.name}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-3">
                    <TariffCategoryBadge category={t.category} />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{lessons(t, m)}</td>
                  <td className="px-3 py-3">
                    {t.level ? TRAINING_LEVEL_LABELS[t.level] : m.common.any}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {t.lessonDurationMinutes ? m.common.minutes(t.lessonDurationMinutes) : '—'}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {t.validityDays ? m.common.days(t.validityDays) : '—'}
                  </td>
                  <td className="px-3 py-3 font-semibold whitespace-nowrap tabular-nums">
                    {t.currentNetworkPrice ? (
                      formatMoney(t.currentNetworkPrice)
                    ) : (
                      <span className="font-normal text-muted-foreground">
                        {m.tariffs.noNetworkPrice}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {PRICE_SCOPE_LABELS[t.territory]}
                    {t.territoryCity ? `: ${t.territoryCity}` : ''}
                    {t.territoryBranches.length
                      ? `: ${t.territoryBranches.map((b) => b.name).join(', ')}`
                      : ''}
                  </td>
                  <td className="py-3 pr-5 pl-3">
                    <StatusBadge
                      label={t.status === 'ACTIVE' ? m.common.active : m.common.archived}
                      tone={t.status === 'ACTIVE' ? 'success' : 'neutral'}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section className="surface flex items-start gap-4 p-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <Database className="size-6" aria-hidden />
        </span>
        <div>
          <h2 className="font-semibold">{m.tariffs.historyTitle}</h2>
          <p className="text-sm text-muted-foreground">{m.tariffs.historyText}</p>
        </div>
      </section>

      <CoachCategoriesSection canManage={canManage} />

      {createOpen ? <TariffFormDialog open={createOpen} onOpenChange={setCreateOpen} /> : null}
    </div>
  );
}
