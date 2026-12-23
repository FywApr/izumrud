import { REPORT_LIMITS, type CatalogDataset, type CatalogDimension } from '@izumrud/shared';
import { Plus, Trash2 } from 'lucide-react';
import { FilterSelect, type FilterOption } from '@/components/common/FilterSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMessages } from '@/shared/i18n';
import { fill, newFilter, type DraftFilter } from './report-utils';

interface Props {
  dataset: CatalogDataset;
  filters: DraftFilter[];
  onChange: (filters: DraftFilter[]) => void;
  /** Значения для измерений-справочников (`lookup: '/branches'`). */
  branchOptions: FilterOption[];
  idPrefix: string;
}

function optionsFor(dim: CatalogDimension, branchOptions: FilterOption[]): FilterOption[] | null {
  if (dim.type === 'enum' && dim.enumValues) {
    return dim.enumValues.map((v) => ({ value: v.value, label: v.label }));
  }
  if (dim.type === 'id' && dim.lookup === '/branches') return branchOptions;
  return null;
}

function ValueInput({
  filter,
  dim,
  options,
  onChange,
  id,
}: {
  filter: DraftFilter;
  dim: CatalogDimension;
  options: FilterOption[] | null;
  onChange: (values: string[]) => void;
  id: string;
}) {
  const t = useMessages().rep.builder;
  const inputType = dim.type === 'date' ? 'date' : dim.type === 'month' ? 'month' : 'text';

  if (filter.op === 'between') {
    return (
      <div className="grid grid-cols-2 gap-2">
        {[0, 1].map((i) => (
          <div key={i} className="space-y-1">
            <Label htmlFor={`${id}-${i}`} className="text-xs text-muted-foreground">
              {i === 0 ? t.filterValueFrom : t.filterValueTo}
            </Label>
            <Input
              id={`${id}-${i}`}
              type={inputType}
              value={filter.values[i] ?? ''}
              onChange={(e) => {
                const next = [filter.values[0] ?? '', filter.values[1] ?? ''];
                next[i] = e.target.value;
                onChange(next);
              }}
            />
          </div>
        ))}
      </div>
    );
  }
  if (options && filter.op === 'eq') {
    return (
      <FilterSelect
        label={t.filterValue}
        className="lg:w-full lg:max-w-none"
        value={filter.values[0] ?? ''}
        options={options}
        onChange={(v) => onChange([v])}
      />
    );
  }
  if (options && filter.op === 'in') {
    return (
      <fieldset className="max-h-40 space-y-1 overflow-auto rounded-lg border p-2">
        <legend className="sr-only">{t.filterValue}</legend>
        {options.map((o) => {
          const checked = filter.values.includes(o.value);
          const cid = `${id}-${o.value}`;
          return (
            <div key={o.value} className="flex items-center gap-2">
              <Checkbox
                id={cid}
                checked={checked}
                onCheckedChange={(c) =>
                  onChange(
                    c === true
                      ? [...filter.values.filter(Boolean), o.value]
                      : filter.values.filter((v) => v !== o.value),
                  )
                }
              />
              <Label htmlFor={cid} className="font-normal">
                {o.label}
              </Label>
            </div>
          );
        })}
      </fieldset>
    );
  }
  if (filter.op === 'in') {
    return (
      <div className="space-y-1">
        <Label htmlFor={id} className="text-xs text-muted-foreground">
          {dim.type === 'id' ? t.filterValuesIds : t.filterValuesList}
        </Label>
        <Input
          id={id}
          value={filter.values.join(', ')}
          onChange={(e) => onChange(e.target.value.split(/[,\s]+/).filter(Boolean))}
        />
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {t.filterValue}
      </Label>
      <Input
        id={id}
        type={inputType}
        value={filter.values[0] ?? ''}
        onChange={(e) => onChange([e.target.value])}
      />
    </div>
  );
}

/** Фильтры по измерениям каталога: только разрешённые операторы и значения набора данных. */
export function FiltersEditor({ dataset, filters, onChange, branchOptions, idPrefix }: Props) {
  const t = useMessages().rep.builder;
  const dims = dataset.dimensions.filter((d) => d.filterOps.length > 0);
  const update = (id: string, patch: Partial<DraftFilter>) =>
    onChange(filters.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  return (
    <div className="space-y-3">
      {filters.map((f, idx) => {
        const dim = dims.find((d) => d.key === f.dimension) ?? dims[0];
        if (!dim) return null;
        const fid = `${idPrefix}-f${f.id}`;
        return (
          <div
            key={f.id}
            role="group"
            aria-label={`${t.filtersTitle} ${idx + 1}`}
            className="space-y-2 rounded-xl border p-3"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <FilterSelect
                label={t.filterDimension}
                className="lg:w-full lg:max-w-none"
                value={dim.key}
                options={dims.map((d) => ({ value: d.key, label: d.label }))}
                onChange={(key) => {
                  const next = dims.find((d) => d.key === key);
                  if (next)
                    onChange(
                      filters.map((x) => (x.id === f.id ? { ...newFilter(next), id: f.id } : x)),
                    );
                }}
              />
              <FilterSelect
                label={t.filterOp}
                className="lg:w-full lg:max-w-none"
                value={f.op}
                options={dim.filterOps.map((op) => ({ value: op, label: t.ops[op] }))}
                onChange={(op) =>
                  update(f.id, {
                    op: op as DraftFilter['op'],
                    values: op === 'between' ? ['', ''] : [''],
                  })
                }
              />
            </div>
            <ValueInput
              id={fid}
              filter={f}
              dim={dim}
              options={optionsFor(dim, branchOptions)}
              onChange={(values) => update(f.id, { values })}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={fill(t.removeFilter, { n: idx + 1 })}
              onClick={() => onChange(filters.filter((x) => x.id !== f.id))}
            >
              <Trash2 aria-hidden />
              {fill(t.removeFilter, { n: idx + 1 })}
            </Button>
          </div>
        );
      })}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={dims.length === 0 || filters.length >= REPORT_LIMITS.maxFilters}
        onClick={() => {
          const first = dims[0];
          if (first) onChange([...filters, newFilter(first)]);
        }}
      >
        <Plus aria-hidden />
        {t.addFilter}
      </Button>
    </div>
  );
}
