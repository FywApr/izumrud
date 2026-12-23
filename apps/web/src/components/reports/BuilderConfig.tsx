import { DateField } from '@/components/common/DateField';
import { REPORT_LIMITS, type CatalogDataset, type ReportCatalog } from '@izumrud/shared';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { FilterSelect, type FilterOption } from '@/components/common/FilterSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useMessages } from '@/shared/i18n';
import { FiltersEditor } from './FiltersEditor';
import {
  fill,
  isComputedDataset,
  moveItem,
  NONE,
  unavailableLabel,
  type BuilderDraft,
} from './report-utils';

interface Props {
  catalog: ReportCatalog;
  dataset: CatalogDataset | undefined;
  draft: BuilderDraft;
  onChange: (draft: BuilderDraft) => void;
  onDatasetChange: (key: string) => void;
  branchOptions: FilterOption[];
}

function toggle(list: string[], key: string, on: boolean): string[] {
  return on ? [...list, key] : list.filter((k) => k !== key);
}

/** Панель параметров конструктора: наборы данных, показатели, строки, столбцы, фильтры, период. */
export function BuilderConfig({
  catalog,
  dataset,
  draft,
  onChange,
  onDatasetChange,
  branchOptions,
}: Props) {
  const m = useMessages();
  const t = m.rep.builder;
  const groupable = dataset?.dimensions.filter((d) => d.groupable) ?? [];
  const computed = isComputedDataset(dataset);
  const dimLabel = (key: string) => dataset?.dimensions.find((d) => d.key === key)?.label ?? key;

  return (
    <div className="space-y-5">
      <FilterSelect
        label={t.dataset}
        className="lg:w-full lg:max-w-none"
        value={draft.dataset}
        options={catalog.datasets.map((d) => ({ value: d.key, label: d.label }))}
        onChange={onDatasetChange}
      />
      {dataset ? (
        <>
          <p className="text-sm text-muted-foreground">{dataset.description}</p>
          {computed ? (
            <p
              role="note"
              className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground"
              data-testid="computed-note"
            >
              {t.computedNote}
            </p>
          ) : null}

          {dataset.timeKind !== 'none' ? (
            <fieldset className="grid grid-cols-2 gap-2">
              <legend className="mb-1 text-sm font-medium">
                {dataset.timeLabel ?? m.rep.period}
              </legend>
              {dataset.timeKind === 'range' ? (
                <div className="space-y-1">
                  <Label htmlFor="bld-from" className="text-xs text-muted-foreground">
                    {m.rep.periodFrom}
                  </Label>
                  <DateField
                    clearable
                    id="bld-from"
                    value={draft.from}
                    onChange={(v) => onChange({ ...draft, from: v })}
                  />
                </div>
              ) : null}
              <div className={`space-y-1 ${dataset.timeKind === 'asof' ? 'col-span-2' : ''}`}>
                <Label htmlFor="bld-to" className="text-xs text-muted-foreground">
                  {dataset.timeKind === 'asof' ? m.rep.asOf : m.rep.periodTo}
                </Label>
                <DateField
                  clearable
                  id="bld-to"
                  value={draft.to}
                  onChange={(v) => onChange({ ...draft, to: v })}
                />
              </div>
            </fieldset>
          ) : null}

          <fieldset className="space-y-2" aria-label={t.measures}>
            <legend className="text-sm font-medium">
              {t.measures}{' '}
              <span className="font-normal text-muted-foreground">
                ({fill(t.measuresHint, { n: REPORT_LIMITS.maxMeasures })})
              </span>
            </legend>
            <div className="max-h-64 space-y-1.5 overflow-auto pr-1">
              {dataset.measures.map((x) => {
                const checked = draft.measures.includes(x.key);
                const id = `bld-m-${x.key}`;
                return (
                  <div key={x.key} className="flex items-start gap-2">
                    <Checkbox
                      id={id}
                      className="mt-0.5"
                      checked={checked}
                      disabled={!checked && draft.measures.length >= REPORT_LIMITS.maxMeasures}
                      onCheckedChange={(c) =>
                        onChange({ ...draft, measures: toggle(draft.measures, x.key, c === true) })
                      }
                    />
                    <Label htmlFor={id} className="flex-col items-start gap-0 font-normal">
                      <span>
                        {x.label}
                        {x.sensitive ? (
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({t.sensitive})
                          </span>
                        ) : null}
                      </span>
                      {x.description ? (
                        <span className="text-xs text-muted-foreground">{x.description}</span>
                      ) : null}
                    </Label>
                  </div>
                );
              })}
            </div>
            {dataset.unavailable.length > 0 ? (
              <div
                className="rounded-lg border border-dashed p-2"
                aria-label={t.unavailableTitle}
                role="group"
              >
                <p className="mb-1 text-xs font-medium">{t.unavailableTitle}</p>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {dataset.unavailable.map((u) => (
                    <li key={u.key}>
                      <span className="font-medium text-foreground">{u.label}</span>:{' '}
                      {unavailableLabel(u, m)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t.rows}{' '}
              <span className="font-normal text-muted-foreground">
                ({fill(t.rowsHint, { n: REPORT_LIMITS.maxRowDimensions })})
              </span>
            </legend>
            <div className="space-y-1.5">
              {groupable.map((d) => {
                const checked = draft.rows.includes(d.key);
                const id = `bld-r-${d.key}`;
                const inColumns = draft.columns.includes(d.key);
                return (
                  <div key={d.key} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={
                        inColumns ||
                        (!checked && draft.rows.length >= REPORT_LIMITS.maxRowDimensions)
                      }
                      onCheckedChange={(c) =>
                        onChange({ ...draft, rows: toggle(draft.rows, d.key, c === true) })
                      }
                    />
                    <Label htmlFor={id} className="font-normal">
                      {d.label}
                    </Label>
                  </div>
                );
              })}
            </div>
            {draft.rows.length > 1 ? (
              <ol aria-label={t.orderTitle} className="space-y-1 rounded-lg border p-2">
                {draft.rows.map((key, i) => (
                  <li key={key} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate">
                      {i + 1}. {dimLabel(key)}
                    </span>
                    <span className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={i === 0}
                        aria-label={fill(t.moveUp, { label: dimLabel(key) })}
                        onClick={() => onChange({ ...draft, rows: moveItem(draft.rows, i, -1) })}
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={i === draft.rows.length - 1}
                        aria-label={fill(t.moveDown, { label: dimLabel(key) })}
                        onClick={() => onChange({ ...draft, rows: moveItem(draft.rows, i, 1) })}
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
          </fieldset>

          <div className="space-y-1">
            <FilterSelect
              label={t.column}
              className="lg:w-full lg:max-w-none"
              disabled={computed}
              value={draft.columns[0] ?? NONE}
              options={[
                { value: NONE, label: t.columnNone },
                ...(computed
                  ? []
                  : groupable
                      .filter((d) => !draft.rows.includes(d.key))
                      .map((d) => ({ value: d.key, label: d.label }))),
              ]}
              onChange={(v) => onChange({ ...draft, columns: v === NONE ? [] : [v] })}
            />
            <p className="text-xs text-muted-foreground">
              {computed ? t.computedColumnOff : t.columnHint}
            </p>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">{t.filtersTitle}</h3>
            {computed ? (
              <p className="text-xs text-muted-foreground">{t.computedFiltersOff}</p>
            ) : (
              <FiltersEditor
                idPrefix="bld"
                dataset={dataset}
                filters={draft.filters}
                branchOptions={branchOptions}
                onChange={(filters) => onChange({ ...draft, filters })}
              />
            )}
          </div>
        </>
      ) : null}
      {catalog.deferred.length > 0 ? (
        <div
          className="rounded-lg border border-dashed p-2"
          role="group"
          aria-label={t.deferredTitle}
        >
          <p className="mb-1 text-xs font-medium">{t.deferredTitle}</p>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {catalog.deferred.map((u) => (
              <li key={u.key}>
                <span className="font-medium text-foreground">{u.label}</span>:{' '}
                {unavailableLabel(u, m)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
