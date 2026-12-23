import {
  PERMISSIONS,
  REPORT_LIMITS,
  type ReportQuery,
  type ReportResult,
  type ReportTemplateView,
} from '@izumrud/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, Play, RotateCcw, Save } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { OrganizationSelect } from '@/components/common/OrganizationSelect';
import { PageHeader } from '@/components/common/PageHeader';
import { useOrganizationScope } from '@/components/common/use-organization-scope';
import { BuilderConfig } from '@/components/reports/BuilderConfig';
import { DrillSheet } from '@/components/reports/DrillSheet';
import { ReportExportControl } from '@/components/reports/ReportExportControl';
import { ReportResultTable } from '@/components/reports/ReportResultTable';
import { SaveTemplateDialog, type SaveTarget } from '@/components/reports/SaveTemplateDialog';
import { TemplatesPanel } from '@/components/reports/TemplatesPanel';
import { useReportBranches, useReportCatalog } from '@/components/reports/report-queries';
import {
  datasetOf,
  draftToQuery,
  emptyDraft,
  fill,
  filterFromApi,
  reportErrorMessage,
  validateDraft,
  type BuilderDraft,
  type DrillTarget,
} from '@/components/reports/report-utils';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { reportsApi } from '@/shared/api/reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { todayInAlmaty } from '@/shared/lib/files';

type Submitted =
  | { kind: 'query'; query: ReportQuery }
  | { kind: 'template'; id: string; from: string; to: string };

/** Конструктор отчётов (ТЗ 2.5.8): параметры → предпросмотр → шаблон / Excel / детализация ячейки. */
export function ReportBuilderPage() {
  const m = useMessages();
  const t = m.rep;
  const { can } = useAuth();
  const scope = useOrganizationScope(PERMISSIONS.ANALYTICS_BUILDER_USE);
  const catalogQuery = useReportCatalog();
  const catalog = catalogQuery.data;
  const branches = useReportBranches(scope.organizationId);
  const panelId = useId();

  const today = todayInAlmaty();
  const [draft, setDraft] = useState<BuilderDraft>(() =>
    emptyDraft(`${today.slice(0, 8)}01`, today),
  );
  const [tab, setTab] = useState('build');
  const [configOpen, setConfigOpen] = useState(true);
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(REPORT_LIMITS.defaultPageSize);
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    description: string | null;
  } | null>(null);
  const [saveTarget, setSaveTarget] = useState<SaveTarget | null>(null);
  const [drill, setDrill] = useState<DrillTarget | null>(null);

  const dataset = datasetOf(catalog, draft.dataset);
  const errors = useMemo(
    () => (catalog && draft.dataset ? validateDraft(draft, dataset, m, catalog.limits) : []),
    [catalog, draft, dataset, m],
  );
  const canTemplates = can(PERMISSIONS.ANALYTICS_REPORT_TEMPLATES_MANAGE);

  const run = useQuery<ReportResult>({
    queryKey: ['reports', 'builder-run', submitted, page, pageSize],
    queryFn: () =>
      submitted?.kind === 'template'
        ? reportsApi.runTemplate(submitted.id, {
            from: submitted.from,
            to: submitted.to,
            page,
            pageSize,
          })
        : reportsApi.run((submitted as { query: ReportQuery }).query, { page, pageSize }),
    enabled: submitted !== null,
    placeholderData: keepPreviousData,
  });

  const drillMeasures = useMemo(() => {
    const ds = datasetOf(catalog, run.data?.dataset ?? '');
    return ds ? new Set(ds.measures.filter((x) => x.drill).map((x) => x.key)) : null;
  }, [catalog, run.data?.dataset]);
  const measureType = datasetOf(catalog, run.data?.dataset ?? '')?.measures.find(
    (x) => x.key === drill?.measure,
  )?.type;

  function changeDataset(key: string) {
    const next = datasetOf(catalog, key);
    setDraft((d) => ({
      ...d,
      dataset: key,
      measures: next?.defaultMeasures.slice(0, REPORT_LIMITS.maxMeasures) ?? [],
      rows: [],
      columns: [],
      filters: [],
    }));
    setEditing(null);
    setSubmitted(null);
  }

  function buildReport() {
    if (errors.length > 0 || !draft.dataset) return;
    setPage(1);
    setSubmitted({ kind: 'query', query: draftToQuery(draft, dataset, scope.organizationParam) });
    setConfigOpen(false);
  }

  function loadTemplate(tpl: ReportTemplateView) {
    const cfg = tpl.config;
    setDraft((d) => ({
      ...d,
      dataset: cfg.dataset,
      measures: cfg.measures,
      rows: cfg.rows ?? [],
      columns: cfg.columns ?? [],
      filters: (cfg.filters ?? []).map(filterFromApi),
      from: cfg.period?.from ?? d.from,
      to: cfg.period?.to ?? d.to,
    }));
    setEditing({ id: tpl.id, name: tpl.name, description: tpl.description ?? null });
    setTab('build');
    setConfigOpen(true);
  }

  function runTemplate(tpl: ReportTemplateView) {
    loadTemplate(tpl);
    const ds = datasetOf(catalog, tpl.dataset);
    const to = tpl.config.period?.to ?? draft.to;
    const from = ds?.timeKind === 'asof' ? to : (tpl.config.period?.from ?? draft.from);
    setPage(1);
    setSubmitted({ kind: 'template', id: tpl.id, from, to });
    setConfigOpen(false);
  }

  const templateConfig = () => ({
    dataset: draft.dataset,
    measures: draft.measures,
    rows: draft.rows,
    columns: draft.columns,
    filters: draftToQuery(draft, dataset).filters ?? [],
  });

  // --- состояния всей страницы
  if (catalogQuery.isLoading || scope.isLoading) {
    return <LoadingSkeleton variant="page" />;
  }
  if (catalogQuery.isError || scope.error) {
    const error = catalogQuery.error ?? scope.error;
    return (
      <ErrorState
        error={error}
        description={reportErrorMessage(error, m)}
        onRetry={() => {
          void catalogQuery.refetch();
          void scope.refetch();
        }}
      />
    );
  }
  if (!catalog || catalog.datasets.length === 0) {
    return <EmptyState title={t.builder.noDatasets} description={t.builder.noDatasetsText} />;
  }

  const configPanel = (
    <div className="surface space-y-4 p-4">
      <OrganizationSelect
        scope={scope}
        className="lg:w-full lg:max-w-none"
        onChange={() => setSubmitted(null)}
      />
      <BuilderConfig
        catalog={catalog}
        dataset={dataset}
        draft={draft}
        onChange={setDraft}
        onDatasetChange={changeDataset}
        branchOptions={branches}
      />
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader title={t.builderTitle} description={t.builderSubtitle} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label={t.tabsLabel}>
          <TabsTrigger value="build">{t.builder.tabs.build}</TabsTrigger>
          <TabsTrigger value="templates">{t.builder.tabs.templates}</TabsTrigger>
        </TabsList>

        <TabsContent value="templates" className="mt-4">
          <TemplatesPanel
            catalog={catalog}
            canManage={canTemplates}
            editingId={editing?.id ?? null}
            onOpen={loadTemplate}
            onRun={runTemplate}
            onArchived={(id) => {
              if (editing?.id === id) setEditing(null);
            }}
          />
        </TabsContent>

        <TabsContent value="build" className="mt-4">
          <div className="grid gap-5 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-3">
              <Button
                type="button"
                variant="outline"
                className="w-full justify-between lg:hidden"
                aria-expanded={configOpen}
                aria-controls={panelId}
                onClick={() => setConfigOpen((v) => !v)}
              >
                {configOpen ? t.builder.hideConfig : t.builder.showConfig}
                <ChevronDown className={configOpen ? 'rotate-180' : ''} aria-hidden />
              </Button>
              <div id={panelId} className={configOpen ? 'block' : 'hidden lg:block'}>
                {configPanel}
              </div>
            </div>

            <div className="min-w-0 space-y-4">
              {editing ? (
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">
                    {fill(t.templates.editing, { name: editing.name })}
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                    {t.templates.stopEditing}
                  </Button>
                </p>
              ) : null}
              <div className="flex flex-wrap items-start gap-2">
                <Button
                  type="button"
                  disabled={!draft.dataset || errors.length > 0}
                  onClick={buildReport}
                >
                  <Play aria-hidden />
                  {run.isFetching && !run.isPlaceholderData ? t.running : t.builder.run}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setDraft(emptyDraft(`${today.slice(0, 8)}01`, today));
                    setSubmitted(null);
                    setEditing(null);
                  }}
                >
                  <RotateCcw aria-hidden />
                  {t.builder.reset}
                </Button>
                {canTemplates ? (
                  <>
                    {editing ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={errors.length > 0 || !draft.dataset}
                        onClick={() =>
                          setSaveTarget({
                            mode: 'update',
                            templateId: editing.id,
                            name: editing.name,
                            description: editing.description,
                          })
                        }
                      >
                        <Save aria-hidden />
                        {t.templates.saveChanges}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={errors.length > 0 || !draft.dataset}
                      onClick={() => setSaveTarget({ mode: 'create', name: '' })}
                    >
                      <Save aria-hidden />
                      {editing ? t.templates.saveNew : t.templates.save}
                    </Button>
                  </>
                ) : null}
                <ReportExportControl
                  disabled={!submitted}
                  getSource={() => {
                    if (!submitted) return null;
                    return submitted.kind === 'query'
                      ? {
                          ...(scope.organizationParam
                            ? { organizationId: scope.organizationParam }
                            : {}),
                          query: submitted.query,
                        }
                      : {
                          ...(scope.organizationParam
                            ? { organizationId: scope.organizationParam }
                            : {}),
                          templateId: submitted.id,
                          from: submitted.from,
                          to: submitted.to,
                        };
                  }}
                />
              </div>
              {!draft.dataset ? (
                <p className="text-sm text-muted-foreground" data-testid="builder-pick-dataset">
                  {t.builder.pickDataset}
                </p>
              ) : null}
              {errors.length > 0 ? (
                <div
                  role="alert"
                  className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm"
                >
                  <p className="font-medium text-destructive">{t.builder.errorsTitle}</p>
                  <ul className="list-disc pl-5">
                    {errors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {!submitted ? (
                <EmptyState title={t.resultTitle} description={t.builder.previewEmpty} />
              ) : run.isLoading ? (
                <LoadingSkeleton variant="table" />
              ) : run.isError ? (
                <ErrorState
                  error={run.error}
                  description={reportErrorMessage(run.error, m)}
                  onRetry={() => void run.refetch()}
                />
              ) : run.data ? (
                <ReportResultTable
                  result={run.data}
                  drillMeasures={drillMeasures}
                  onDrill={setDrill}
                  busy={run.isPlaceholderData}
                  onPageChange={setPage}
                  onPageSizeChange={(s) => {
                    setPageSize(s);
                    setPage(1);
                  }}
                />
              ) : null}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      <DrillSheet
        query={run.data?.query}
        target={drill}
        {...(measureType ? { measureType } : {})}
        onClose={() => setDrill(null)}
      />
      <SaveTemplateDialog
        target={saveTarget}
        config={templateConfig()}
        organizationId={scope.organizationParam}
        onClose={() => setSaveTarget(null)}
        onSaved={(tpl) => {
          setEditing({ id: tpl.id, name: tpl.name, description: tpl.description ?? null });
          setSaveTarget(null);
          toast.dismiss();
        }}
      />
    </div>
  );
}
