import { DateField } from '@/components/common/DateField';
import type {
  BaseReportInfo,
  BaseReportRunRequest,
  CatalogDataset,
  ReportResult,
} from '@izumrud/shared';
import { PERMISSIONS, REPORT_LIMITS } from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Play } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { DrillSheet } from '@/components/reports/DrillSheet';
import { FiltersEditor } from '@/components/reports/FiltersEditor';
import { ReportExportControl } from '@/components/reports/ReportExportControl';
import { ReportResultTable } from '@/components/reports/ReportResultTable';
import {
  fill,
  filterToApi,
  periodMonths,
  reportErrorMessage,
  unavailableLabel,
  type DraftFilter,
  type DrillTarget,
} from '@/components/reports/report-utils';
import { useReportBranches, useReportCatalog } from '@/components/reports/report-queries';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { reportsApi } from '@/shared/api/reports-api';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

const ALL = '__all__';

interface Draft {
  from: string;
  to: string;
  branchId: string;
  filters: DraftFilter[];
}

function toRequest(
  draft: Draft,
  info: BaseReportInfo,
  organizationId: string | undefined,
  asof: boolean,
): BaseReportRunRequest {
  const filters = draft.filters.flatMap((f) => {
    const api = filterToApi(f);
    return api ? [api] : [];
  });
  return {
    ...(organizationId ? { organizationId } : {}),
    ...(draft.branchId && info.filters.includes('branch') ? { branchId: draft.branchId } : {}),
    ...(info.filters.includes('period')
      ? { from: asof ? draft.to : draft.from, to: draft.to }
      : {}),
    ...(filters.length > 0 ? { filters } : {}),
  };
}

function Runner({ info }: { info: BaseReportInfo }) {
  const m = useMessages();
  const t = m.rep;
  const scope = useOrganizationScope(PERMISSIONS.ANALYTICS_REPORTS_READ);
  const catalog = useReportCatalog();
  const branches = useReportBranches(scope.organizationId);
  const dataset: CatalogDataset | undefined = catalog.data?.datasets.find(
    (d) => d.key === info.dataset,
  );
  const asof = dataset?.timeKind === 'asof';
  const hasPeriod = info.filters.includes('period');
  const today = todayInAlmaty();
  const [initial] = useState<Draft>(() => ({
    from: `${today.slice(0, 8)}01`,
    to: today,
    branchId: '',
    filters: [],
  }));
  const [draft, setDraft] = useState<Draft>(initial);
  const [applied, setApplied] = useState<BaseReportRunRequest | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(REPORT_LIMITS.defaultPageSize);
  const [target, setTarget] = useState<DrillTarget | null>(null);

  const ready =
    !scope.isLoading && !scope.error && (info.source !== 'builder' || !catalog.isLoading);
  // Первый запуск — автоматически с параметрами по умолчанию; дальше только по кнопке «Сформировать».
  const request = useMemo(
    () => applied ?? (ready ? toRequest(initial, info, scope.organizationParam, asof) : null),
    [applied, ready, initial, info, scope.organizationParam, asof],
  );

  const periodError =
    hasPeriod && !asof
      ? !draft.from || !draft.to
        ? m.rep.builder.valid.periodRequired
        : draft.from > draft.to
          ? m.rep.builder.valid.periodOrder
          : periodMonths(draft.from, draft.to) > REPORT_LIMITS.maxPeriodMonths
            ? fill(m.rep.builder.valid.periodMax, { n: REPORT_LIMITS.maxPeriodMonths })
            : null
      : hasPeriod && !draft.to
        ? m.rep.builder.valid.dateRequired
        : null;

  const run = useQuery<ReportResult>({
    queryKey: ['reports', 'base-run', info.key, request, page, pageSize],
    queryFn: () => reportsApi.baseRun(info.key, { ...request, page, pageSize }),
    enabled: request !== null,
    placeholderData: keepPreviousData,
  });

  const drillMeasures = useMemo(
    () => (dataset ? new Set(dataset.measures.filter((x) => x.drill).map((x) => x.key)) : null),
    [dataset],
  );
  const measureType = dataset?.measures.find((x) => x.key === target?.measure)?.type;
  const editorDataset = dataset
    ? {
        ...dataset,
        dimensions: dataset.dimensions.filter(
          (d) => !(info.filters.includes('branch') && d.key === 'branch') && d.key !== 'org',
        ),
      }
    : null;

  return (
    <div className="space-y-5">
      <form
        className="surface space-y-4 p-4"
        aria-label={t.filters}
        onSubmit={(e) => {
          e.preventDefault();
          if (periodError) return;
          setPage(1);
          setApplied(toRequest(draft, info, scope.organizationParam, asof));
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <OrganizationSelect
            scope={scope}
            className="lg:w-full lg:max-w-none"
            onChange={() => {
              setDraft((d) => ({ ...d, branchId: '' }));
              setApplied(null);
              setPage(1);
            }}
          />
          {info.filters.includes('branch') ? (
            <FilterSelect
              label={t.branch}
              className="lg:w-full lg:max-w-none"
              value={draft.branchId || ALL}
              options={[{ value: ALL, label: t.allBranches }, ...branches]}
              onChange={(v) => setDraft({ ...draft, branchId: v === ALL ? '' : v })}
            />
          ) : null}
          {hasPeriod && !asof ? (
            <div className="space-y-1">
              <Label htmlFor="rep-from" className="text-[11px] text-muted-foreground">
                {t.periodFrom}
              </Label>
              <DateField
                clearable
                id="rep-from"
                className="h-12"
                value={draft.from}
                onChange={(v) => setDraft({ ...draft, from: v })}
              />
            </div>
          ) : null}
          {hasPeriod ? (
            <div className="space-y-1">
              <Label htmlFor="rep-to" className="text-[11px] text-muted-foreground">
                {asof ? t.asOf : t.periodTo}
              </Label>
              <DateField
                clearable
                id="rep-to"
                className="h-12"
                value={draft.to}
                onChange={(v) => setDraft({ ...draft, to: v })}
              />
            </div>
          ) : null}
        </div>
        {editorDataset && editorDataset.dimensions.some((d) => d.filterOps.length > 0) ? (
          <FiltersEditor
            idPrefix="base"
            dataset={editorDataset}
            filters={draft.filters}
            branchOptions={branches}
            onChange={(filters) => setDraft({ ...draft, filters })}
          />
        ) : null}
        {periodError ? (
          <p role="alert" className="text-sm text-destructive">
            {periodError}
          </p>
        ) : null}
        <div className="flex flex-wrap items-start gap-3">
          <Button type="submit" disabled={Boolean(periodError) || !ready || run.isFetching}>
            <Play aria-hidden />
            {run.isFetching && !run.isPlaceholderData ? t.running : t.apply}
          </Button>
          {info.exportable ? (
            <ReportExportControl
              disabled={!request}
              getSource={() =>
                request
                  ? {
                      ...(scope.organizationParam
                        ? { organizationId: scope.organizationParam }
                        : {}),
                      baseReport: { key: info.key, ...request },
                    }
                  : null
              }
            />
          ) : null}
        </div>
      </form>

      {scope.error ? (
        <ErrorState error={scope.error} onRetry={() => void scope.refetch()} />
      ) : run.isLoading ? (
        <LoadingSkeleton variant="table" />
      ) : run.isError ? (
        <ErrorState
          error={run.error}
          description={reportErrorMessage(run.error, m)}
          onRetry={() => void run.refetch()}
        />
      ) : run.data ? (
        <>
          <ReportResultTable
            result={run.data}
            drillMeasures={drillMeasures}
            onDrill={setTarget}
            busy={run.isPlaceholderData}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
          {!run.data.drillable ? (
            <p className="text-xs text-muted-foreground">{t.drillNotAvailable}</p>
          ) : null}
        </>
      ) : null}
      <DrillSheet
        query={run.data?.query}
        target={target}
        {...(measureType ? { measureType } : {})}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}

/** Запуск базового отчёта ТЗ 2.5.1: параметры, таблица результата, детализация, выгрузка. */
export function BaseReportPage() {
  const m = useMessages();
  const { key = '' } = useParams();
  const list = useQuery({ queryKey: ['reports', 'base'], queryFn: () => reportsApi.baseList() });
  const info = list.data?.find((r) => r.key === key);
  return (
    <div className="space-y-5">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link to="/reports">
          <ArrowLeft aria-hidden />
          {m.rep.back}
        </Link>
      </Button>
      {list.isLoading ? (
        <LoadingSkeleton variant="page" />
      ) : list.isError ? (
        <ErrorState
          error={list.error}
          description={reportErrorMessage(list.error, m)}
          onRetry={() => void list.refetch()}
        />
      ) : !info || info.source === 'existing' ? (
        <EmptyState title={m.rep.forbiddenTitle} description={m.rep.notFound} />
      ) : info.unavailable ? (
        <>
          <PageHeader title={info.title} description={info.description} />
          <EmptyState
            title={m.rep.methodNotApproved}
            description={unavailableLabel(info.unavailable, m)}
          />
        </>
      ) : (
        <>
          <PageHeader title={info.title} description={info.description} />
          <Runner info={info} />
        </>
      )}
    </div>
  );
}
