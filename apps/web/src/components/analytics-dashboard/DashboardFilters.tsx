import { FilterSelect } from '@/components/common/FilterSelect';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { DateField } from '@/components/common/DateField';
import { Label } from '@/components/ui/label';
import { useMessages } from '@/shared/i18n';
import type { DashboardScope } from './use-dashboard-scope';

const ALL = '__all__';

/** Организация, филиал и период; состояние филиала и периода — в URL. */
export function DashboardFilters({
  state,
  withBranch = true,
  extra,
}: {
  state: DashboardScope;
  withBranch?: boolean;
  extra?: React.ReactNode;
}) {
  const t = useMessages().ad.filters;
  const { scope, filters, branches, branchId } = state;
  return (
    <div className="space-y-2">
      <div className="surface grid grid-cols-1 items-end gap-3 p-3 sm:grid-cols-2 lg:flex lg:flex-wrap">
        <OrganizationSelect scope={scope} onChange={() => filters.clear(['branchId'])} />
        {withBranch ? (
          <FilterSelect
            label={t.branch}
            value={branchId ?? ALL}
            onChange={(v) => filters.set('branchId', v === ALL ? '' : v)}
            options={[
              { value: ALL, label: t.allBranches },
              ...branches.map((b) => ({ value: b.id, label: b.name })),
            ]}
          />
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="ad-from" className="text-[11px] text-muted-foreground">
            {t.from}
          </Label>
          <DateField
            id="ad-from"
            className="h-12"
            value={filters.from}
            onChange={(iso) => filters.set('from', iso)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ad-to" className="text-[11px] text-muted-foreground">
            {t.to}
          </Label>
          <DateField
            id="ad-to"
            className="h-12"
            value={filters.to}
            onChange={(iso) => filters.set('to', iso)}
          />
        </div>
        {extra}
      </div>
      {filters.periodInvalid ? (
        <p role="alert" className="text-sm text-destructive">
          {t.periodInvalid}
        </p>
      ) : null}
    </div>
  );
}
