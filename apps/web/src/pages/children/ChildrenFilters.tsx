import { CHILD_STATUSES, CHILD_STATUS_LABELS, type ChildStatus } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { FilterBar } from '@/components/common/FilterBar';
import { SearchInput } from '@/components/common/SearchInput';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { accessBranchesApi } from '@/shared/api/children-api';
import { useMessages } from '@/shared/i18n';

export interface ChildrenFilterState {
  search: string;
  status?: ChildStatus;
  branchId?: string;
  ageFrom?: number;
  ageTo?: number;
  medical?: 'VALID' | 'EXPIRED' | 'MISSING';
  sortBy: 'name' | 'birthDate' | 'createdAt' | 'code';
}

interface ChildrenFiltersProps {
  value: ChildrenFilterState;
  onChange: (patch: Partial<ChildrenFilterState>) => void;
  onReset: () => void;
}

const ALL = '__all__';

/** Фильтр будущего модуля: показан, но явно неактивен (не создаёт видимость работы). */
function UnavailableFilter({ label, module }: { label: string; module: string }) {
  const m = useMessages().cp.filters;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex">
          <span
            aria-disabled
            className="inline-flex h-8 items-center rounded-lg border border-dashed px-2.5 text-sm text-muted-foreground/70"
          >
            {label}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {m.unavailableHint} {module}
      </TooltipContent>
    </Tooltip>
  );
}

export function ChildrenFilters({ value, onChange, onReset }: ChildrenFiltersProps) {
  const m = useMessages();
  const f = m.cp.filters;
  const branches = useQuery({
    queryKey: ['access-branches', 'children.read'],
    queryFn: () => accessBranchesApi.list('children.read'),
  });
  const hasActive = Boolean(
    value.search ||
    value.status ||
    value.branchId ||
    value.ageFrom !== undefined ||
    value.ageTo !== undefined ||
    value.medical,
  );

  const toAge = (raw: string) => {
    if (raw === '') return undefined;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n <= 30 ? n : undefined;
  };

  return (
    <div className="space-y-2">
      <FilterBar hasActiveFilters={hasActive} onReset={onReset}>
        <SearchInput
          value={value.search}
          onChange={(search) => onChange({ search })}
          placeholder={m.cp.list.searchPlaceholder}
          className="sm:max-w-sm"
        />
        <Select
          value={value.status ?? ALL}
          onValueChange={(v) => onChange({ status: v === ALL ? undefined : (v as ChildStatus) })}
        >
          <SelectTrigger aria-label={f.status} className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{f.statusAll}</SelectItem>
            {CHILD_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {CHILD_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(branches.data?.length ?? 0) > 1 ? (
          <Select
            value={value.branchId ?? ALL}
            onValueChange={(v) => onChange({ branchId: v === ALL ? undefined : v })}
          >
            <SelectTrigger aria-label={f.branch} className="w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{f.branchAll}</SelectItem>
              {branches.data?.map((branch) => (
                <SelectItem key={branch.id} value={branch.id}>
                  {branch.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <div className="flex items-center gap-1.5">
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={30}
            aria-label={f.ageFrom}
            placeholder={f.ageFrom}
            className="w-28"
            value={value.ageFrom ?? ''}
            onChange={(e) => onChange({ ageFrom: toAge(e.target.value) })}
          />
          <span className="text-sm text-muted-foreground">{f.ageTo}</span>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={30}
            aria-label={`Возраст ${f.ageTo}`}
            className="w-20"
            value={value.ageTo ?? ''}
            onChange={(e) => onChange({ ageTo: toAge(e.target.value) })}
          />
        </div>
        <Select
          value={value.medical ?? ALL}
          onValueChange={(v) =>
            onChange({ medical: v === ALL ? undefined : (v as ChildrenFilterState['medical']) })
          }
        >
          <SelectTrigger aria-label={f.medical} className="w-full sm:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>
              {f.medical}: {f.medicalAll}
            </SelectItem>
            {(['VALID', 'EXPIRED', 'MISSING'] as const).map((status) => (
              <SelectItem key={status} value={status}>
                {f.medical}: {m.cp.medical[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={value.sortBy}
          onValueChange={(v) => onChange({ sortBy: v as ChildrenFilterState['sortBy'] })}
        >
          <SelectTrigger aria-label={f.sort} className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(['name', 'birthDate', 'createdAt', 'code'] as const).map((key) => (
              <SelectItem key={key} value={key}>
                {m.cp.sort[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <div className="flex flex-wrap gap-1.5" aria-label="Фильтры будущих модулей">
        <UnavailableFilter label={f.group} module={m.cp.notConnected.modules.groups} />
        <UnavailableFilter label={f.coach} module={m.cp.notConnected.modules.groups} />
        <UnavailableFilter label={f.subscription} module={m.cp.notConnected.modules.enrollments} />
        <UnavailableFilter label={f.debt} module={m.cp.notConnected.modules.finance} />
        <UnavailableFilter label={f.tags} module="(справочник тегов не согласован)" />
      </div>
    </div>
  );
}
