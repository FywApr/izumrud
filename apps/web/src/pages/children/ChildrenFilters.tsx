import {
  CHILD_STATUSES,
  CHILD_STATUS_LABELS,
  PERMISSIONS,
  type ChildStatus,
} from '@izumrud/shared';
import { MEDICAL_FILTERS, type MedicalFilter } from '@/components/children-parents/child-status';
import { useQuery } from '@tanstack/react-query';
import { FilterX, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { FilterBox, FilterSelect, UnavailableFilter } from '@/components/common/FilterSelect';
import { SearchInput } from '@/components/common/SearchInput';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { workStatusesApi } from '@/shared/api/care-api';
import { accessBranchesApi } from '@/shared/api/children-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

export interface ChildrenFilterState {
  search: string;
  status?: ChildStatus;
  branchId?: string;
  ageFrom?: number;
  ageTo?: number;
  medical?: MedicalFilter;
  /** ТЗ 2.1.25: «Пробное занятие» — записанные на пробное (виден МОПу с момента записи). */
  trial?: 'UPCOMING' | 'ANY' | 'NOT_BOOKED';
  debt?: 'WITH_DEBT';
  /** Рабочий статус из справочника (Замечания 30.11, 1.8). */
  workStatusId?: string;
  sortBy: 'name' | 'birthDate' | 'createdAt' | 'code' | 'status';
  sortOrder: 'asc' | 'desc';
}

interface ChildrenFiltersProps {
  value: ChildrenFilterState;
  onChange: (patch: Partial<ChildrenFilterState>) => void;
  onReset: () => void;
}

const ALL = '__all__';

/** Панель поиска и фильтров реестра детей. Все рабочие фильтры отправляются на сервер. */
export function ChildrenFilters({ value, onChange, onReset }: ChildrenFiltersProps) {
  const m = useMessages();
  const f = m.cp.filters;
  const { can } = useAuth();
  const branches = useQuery({
    queryKey: ['access-branches', 'children.read'],
    queryFn: () => accessBranchesApi.list('children.read'),
  });
  const workStatuses = useQuery({
    queryKey: ['work-statuses', 'active'],
    queryFn: () => workStatusesApi.list(false),
    staleTime: 60_000,
  });
  const hasActive = Boolean(
    value.search ||
    value.status ||
    value.branchId ||
    value.ageFrom !== undefined ||
    value.ageTo !== undefined ||
    value.medical ||
    value.trial ||
    value.debt ||
    value.workStatusId,
  );
  const toAge = (raw: string) => {
    if (raw === '') return undefined;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 30 ? n : undefined;
  };
  const unavailable = (module: string) => `${f.unavailableHint} ${module}`;
  // На узких экранах фильтры свёрнуты за кнопкой; на десктопе всегда раскрыты.
  const [expanded, setExpanded] = useState(false);
  const activeCount = [
    value.status,
    value.branchId,
    value.ageFrom,
    value.ageTo,
    value.medical,
    value.trial,
    value.debt,
    value.workStatusId,
  ].filter((v) => v !== undefined).length;

  return (
    <div role="search" aria-label={m.common.filters} className="surface p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
        <SearchInput
          value={value.search}
          onChange={(search) => onChange({ search })}
          placeholder={m.cp.list.searchPlaceholder}
          className="sm:col-span-2 sm:max-w-none lg:min-w-80 lg:flex-[2_1_20rem] [&_input]:h-12 [&_input]:rounded-xl"
        />
        <Button
          type="button"
          variant="outline"
          className="h-12 rounded-xl lg:hidden"
          aria-expanded={expanded}
          aria-controls="children-filter-fields"
          onClick={() => setExpanded((v) => !v)}
        >
          <SlidersHorizontal aria-hidden />
          {m.common.filters}
          {activeCount ? (
            <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {activeCount}
            </span>
          ) : null}
        </Button>
        <div
          id="children-filter-fields"
          className={cn(
            'grid grid-cols-1 gap-2 sm:col-span-2 sm:grid-cols-2 lg:contents',
            expanded ? '' : 'max-lg:hidden',
          )}
        >
          {(branches.data?.length ?? 0) > 1 ? (
            <FilterSelect
              label={f.branch}
              className="lg:w-56"
              value={value.branchId ?? ALL}
              onChange={(v) => onChange({ branchId: v === ALL ? undefined : v })}
              options={[
                { value: ALL, label: f.branchAll },
                ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          ) : null}
          <UnavailableFilter
            label={f.group}
            valueLabel={m.cp.notConnected.noData}
            hint={unavailable(m.cp.notConnected.modules.groups)}
          />
          <UnavailableFilter
            label={f.coach}
            valueLabel={m.cp.notConnected.noData}
            hint={unavailable(m.cp.notConnected.modules.groups)}
          />
          <FilterSelect
            label={f.status}
            className="lg:w-48"
            value={value.status ?? ALL}
            onChange={(v) => onChange({ status: v === ALL ? undefined : (v as ChildStatus) })}
            options={[
              { value: ALL, label: f.statusAll },
              ...CHILD_STATUSES.map((s) => ({ value: s, label: CHILD_STATUS_LABELS[s] })),
            ]}
          />
          <FilterBox label={f.age}>
            <span className="flex items-center gap-1 text-sm">
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                aria-label={f.ageFrom}
                placeholder={f.ageFromShort}
                className="w-10 bg-transparent font-medium outline-none placeholder:text-muted-foreground/70"
                value={value.ageFrom ?? ''}
                onChange={(e) => onChange({ ageFrom: toAge(e.target.value) })}
              />
              <span className="text-muted-foreground">–</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                aria-label={`Возраст ${f.ageTo}`}
                placeholder={f.ageTo}
                className="w-10 bg-transparent font-medium outline-none placeholder:text-muted-foreground/70"
                value={value.ageTo ?? ''}
                onChange={(e) => onChange({ ageTo: toAge(e.target.value) })}
              />
            </span>
          </FilterBox>
          <FilterSelect
            label={f.medical}
            value={value.medical ?? ALL}
            onChange={(v) =>
              onChange({ medical: v === ALL ? undefined : (v as ChildrenFilterState['medical']) })
            }
            options={[
              { value: ALL, label: f.medicalAll },
              ...MEDICAL_FILTERS.map((s) => ({ value: s, label: m.cp.medical[s] })),
            ]}
          />
          <FilterSelect
            label="Пробное занятие"
            value={value.trial ?? ALL}
            onChange={(v) =>
              onChange({ trial: v === ALL ? undefined : (v as ChildrenFilterState['trial']) })
            }
            options={[
              { value: ALL, label: 'Пробное: все' },
              { value: 'UPCOMING', label: 'Записан на пробное' },
              { value: 'ANY', label: 'Были записи на пробное' },
              // Д4: статус «Пробное» без активной записи — список для МОП.
              ...(can(PERMISSIONS.TRIALS_MANAGE)
                ? [
                    {
                      value: 'NOT_BOOKED',
                      label: `${m.mop.list.notBooked} (${m.mop.list.notBookedHint.toLowerCase()})`,
                    },
                  ]
                : []),
            ]}
          />
          <UnavailableFilter
            label={f.subscription}
            valueLabel={m.cp.notConnected.noData}
            hint={unavailable(m.cp.notConnected.modules.enrollments)}
          />
          <FilterSelect
            label={f.debt}
            value={value.debt ?? ALL}
            onChange={(v) => onChange({ debt: v === ALL ? undefined : 'WITH_DEBT' })}
            options={[
              { value: ALL, label: 'Задолженность: все' },
              { value: 'WITH_DEBT', label: 'С задолженностью' },
            ]}
          />
          {workStatuses.data && workStatuses.data.length > 0 ? (
            <FilterSelect
              label={f.workStatus}
              value={value.workStatusId ?? ALL}
              onChange={(v) => onChange({ workStatusId: v === ALL ? undefined : v })}
              options={[
                { value: ALL, label: f.workStatusAll },
                ...workStatuses.data.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          ) : null}
          <UnavailableFilter
            label={f.tags}
            valueLabel={m.cp.notConnected.noData}
            hint={f.tagsHint}
          />
        </div>
        {hasActive ? (
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start sm:col-span-2 lg:ml-auto"
            onClick={onReset}
          >
            <FilterX aria-hidden />
            {m.common.reset}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
