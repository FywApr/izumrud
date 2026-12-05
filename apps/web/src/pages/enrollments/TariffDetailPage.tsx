import {
  PERMISSIONS,
  PRICE_SCOPE_LABELS,
  TRAINING_LEVEL_LABELS,
  type TariffDetail,
} from '@izumrud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Pencil, Plus, Tags } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { MassRecalcSection } from '@/components/finance/MassRecalcSection';
import { PageHeader } from '@/components/common/PageHeader';
import { StatusBadge } from '@/components/common/StatusBadge';
import { TariffCategoryBadge } from '@/components/enrollments/badges';
import { Button } from '@/components/ui/button';
import { tariffsApi } from '@/shared/api/enrollments-api';
import { toApiError, type ApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { formatDate, formatDateTime, formatMoney } from '@/shared/lib/format';
import { PanelCard } from '../children/detail/ChildSidePanel';
import { PriceVersionDialog, TariffFormDialog } from './TariffFormDialog';

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

/** Карточка тарифа с историей версий цены (ТЗ 2.2.1). */
export function TariffDetailPage() {
  const m = useMessages().en;
  const f = m.tariffForm;
  const { id = '' } = useParams();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const tariff = useQuery<TariffDetail, ApiError>({
    queryKey: ['tariffs', id],
    queryFn: () => tariffsApi.get(id),
  });
  const status = useMutation({
    mutationFn: (next: 'ACTIVE' | 'ARCHIVED') => tariffsApi.update(id, { status: next }),
    onSuccess: (saved) => {
      queryClient.setQueryData(['tariffs', id], saved);
      void queryClient.invalidateQueries({ queryKey: ['tariffs'] });
      toast.success(m.tariffs.updated);
    },
    onError: (error) => toast.error(toApiError(error).message),
  });

  if (tariff.isLoading) return <LoadingSkeleton variant="page" />;
  if (tariff.error || !tariff.data)
    return <ErrorState requestId={tariff.error?.requestId} onRetry={() => void tariff.refetch()} />;
  const t = tariff.data;
  const canManage = can(PERMISSIONS.TARIFFS_MANAGE);
  const active = t.status === 'ACTIVE';

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.name}
        description={m.tariffs.subtitle}
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              {active ? (
                <Button onClick={() => setVersionOpen(true)}>
                  <Plus aria-hidden />
                  {m.tariffs.addVersion}
                </Button>
              ) : null}
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <Pencil aria-hidden />
                {m.tariffs.edit}
              </Button>
              <Button
                variant="outline"
                disabled={status.isPending}
                onClick={() => status.mutate(active ? 'ARCHIVED' : 'ACTIVE')}
              >
                {active ? <Archive aria-hidden /> : <ArchiveRestore aria-hidden />}
                {active ? m.tariffs.archive : m.tariffs.restore}
              </Button>
            </div>
          ) : (
            <span className="text-sm text-muted-foreground">{m.tariffs.readOnly}</span>
          )
        }
      />
      <section className="surface p-4 sm:p-5" aria-label={t.name}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <TariffCategoryBadge category={t.category} />
          <StatusBadge
            label={active ? m.common.active : m.common.archived}
            tone={active ? 'success' : 'neutral'}
          />
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Item label={f.direction}>{t.direction?.name ?? m.common.any}</Item>
          <Item label={f.level}>{t.level ? TRAINING_LEVEL_LABELS[t.level] : m.common.any}</Item>
          <Item label={f.perWeek}>{t.lessonsPerWeek ?? '—'}</Item>
          <Item label={f.perMonth}>{t.lessonsPerMonth ?? '—'}</Item>
          <Item label={f.duration}>{t.lessonDurationMinutes ?? '—'}</Item>
          <Item label={f.validity}>{t.validityDays ?? '—'}</Item>
          <Item label={f.territory}>
            {PRICE_SCOPE_LABELS[t.territory]}
            {t.territoryCity ? `: ${t.territoryCity}` : ''}
            {t.territoryBranches.length
              ? `: ${t.territoryBranches.map((b) => b.name).join(', ')}`
              : ''}
          </Item>
          <Item label={m.tariffs.columns.price}>{formatMoney(t.currentNetworkPrice)}</Item>
        </dl>
      </section>
      <PanelCard icon={Tags} title={m.tariffs.versions}>
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50 text-left text-[13px] text-muted-foreground">
              <tr>
                {[
                  f.effectiveFrom,
                  f.price,
                  f.surcharge,
                  f.scope,
                  f.versionComment,
                  m.detail.soldBy,
                ].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 font-medium first:pl-5 last:pr-5">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.priceVersions.map((v) => (
                <tr key={v.id} className="border-t border-border/60" data-testid="price-version">
                  <td className="py-2.5 pr-3 pl-5 whitespace-nowrap">
                    {formatDate(v.effectiveFrom, { timeZone: 'UTC' })}
                  </td>
                  <td className="px-3 py-2.5 font-semibold tabular-nums">
                    {formatMoney(v.amount)}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums">
                    {v.surchargeAmount ? formatMoney(v.surchargeAmount) : '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {PRICE_SCOPE_LABELS[v.scope]}
                    {v.city ? `: ${v.city}` : ''}
                    {v.branches.length ? `: ${v.branches.map((b) => b.name).join(', ')}` : ''}
                    {v.coachCategory ? (
                      <span className="block text-xs text-muted-foreground">
                        {m.v2.coachCategory}: {v.coachCategory.name}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">{v.comment ?? '—'}</td>
                  <td className="py-2.5 pr-5 pl-3 text-xs text-muted-foreground">
                    {v.createdBy?.fullName ?? '—'}
                    <span className="block">{formatDateTime(v.createdAt)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{m.tariffs.historyText}</p>
      </PanelCard>
      <MassRecalcSection tariff={t} />
      {editOpen ? <TariffFormDialog open={editOpen} onOpenChange={setEditOpen} tariff={t} /> : null}
      {versionOpen ? (
        <PriceVersionDialog open={versionOpen} onOpenChange={setVersionOpen} tariff={t} />
      ) : null}
    </div>
  );
}
