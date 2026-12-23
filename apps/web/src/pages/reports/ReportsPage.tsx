import { PERMISSIONS, type BaseReportInfo } from '@izumrud/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Info, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ExportsList } from '@/components/reports/ExportsList';
import {
  reportWebRoute,
  reportErrorMessage,
  splitReportDescription,
} from '@/components/reports/report-utils';
import { SearchInput } from '@/components/common/SearchInput';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { reportsApi } from '@/shared/api/reports-api';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

function ReportCard({ report }: { report: BaseReportInfo }) {
  const m = useMessages();
  const t = m.rep;
  const route = report.source === 'existing' ? reportWebRoute(report) : null;
  const { text, refs } = splitReportDescription(report.description);
  // Основание — только пункты ТЗ; коды открытых вопросов и ADR пользователю не показываются.
  const basis = [...new Set(refs.filter((r) => r.startsWith('ТЗ')))];
  return (
    <li className="surface flex flex-col gap-3 p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-base leading-snug font-semibold">{report.title}</h3>
          {basis.length > 0 ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`${t.basisLabel}: ${report.title}`}
                  className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Info className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {t.basisLabel}: {basis.join(', ')}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">{text}</p>
        {report.unavailable ? (
          <Badge variant="outline" className="h-auto whitespace-normal">
            {t.methodNotApproved}
          </Badge>
        ) : null}
      </div>
      {report.unavailable ? null : report.source === 'existing' ? (
        route ? (
          <Button asChild variant="outline" size="sm" className="self-start">
            <Link to={route} aria-label={`${t.openInSection}: ${report.title}`}>
              {t.openInSection}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{t.noLink}</p>
        )
      ) : (
        <Button asChild size="sm" className="self-start">
          <Link
            to={`/reports/base/${encodeURIComponent(report.key)}`}
            aria-label={`${t.open}: ${report.title}`}
          >
            {t.open}
            <ArrowRight aria-hidden />
          </Link>
        </Button>
      )}
    </li>
  );
}

function Group({ title, items }: { title: string; items: BaseReportInfo[] }) {
  if (items.length === 0) return null;
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="text-base font-semibold">{title}</h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((r) => (
          <ReportCard key={r.key} report={r} />
        ))}
      </ul>
    </section>
  );
}

const SEARCH_THRESHOLD = 10;

function BaseReportsList() {
  const m = useMessages();
  const t = m.rep;
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['reports', 'base'], queryFn: () => reportsApi.baseList() });
  if (q.isLoading) return <LoadingSkeleton variant="table" />;
  if (q.isError)
    return (
      <ErrorState
        error={q.error}
        description={reportErrorMessage(q.error, m)}
        onRetry={() => void q.refetch()}
      />
    );
  const all = q.data ?? [];
  if (all.length === 0)
    return <EmptyState title={t.baseEmptyTitle} description={t.baseEmptyText} />;
  const needle = search.trim().toLowerCase();
  const list = needle ? all.filter((r) => r.title.toLowerCase().includes(needle)) : all;
  return (
    <div className="space-y-6">
      {all.length > SEARCH_THRESHOLD ? (
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={t.searchPlaceholder}
          debounceMs={150}
        />
      ) : null}
      {list.length === 0 ? (
        <EmptyState title={t.searchEmpty} />
      ) : (
        <>
          <Group
            title={t.groups.operational}
            items={list.filter((r) => r.source !== 'existing' && !r.unavailable)}
          />
          <Group title={t.groups.existing} items={list.filter((r) => r.source === 'existing')} />
          <Group title={t.groups.pending} items={list.filter((r) => r.unavailable)} />
        </>
      )}
    </div>
  );
}

/** «Отчёты»: базовые отчёты ТЗ 2.5.1, ссылки на существующие отчёты и «Мои выгрузки». */
export function ReportsPage() {
  const m = useMessages();
  const t = m.rep;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const canExport = can(PERMISSIONS.ANALYTICS_REPORTS_EXPORT);
  const tab = params.get('tab') === 'exports' && canExport ? 'exports' : 'base';
  return (
    <div className="space-y-5">
      <PageHeader
        title={t.title}
        description={t.subtitle}
        actions={
          can(PERMISSIONS.ANALYTICS_BUILDER_USE) ? (
            <Button asChild>
              <Link to="/reports/builder">
                <SlidersHorizontal aria-hidden />
                {t.openBuilder}
              </Link>
            </Button>
          ) : null
        }
      />
      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === 'exports') next.set('tab', 'exports');
          else next.delete('tab');
          setParams(next, { replace: true });
        }}
      >
        {canExport ? (
          <TabsList aria-label={t.tabsLabel}>
            <TabsTrigger value="base">{t.tabs.base}</TabsTrigger>
            <TabsTrigger value="exports">{t.tabs.exports}</TabsTrigger>
          </TabsList>
        ) : null}
        <TabsContent value="base" className="mt-4">
          <BaseReportsList />
        </TabsContent>
        {canExport ? (
          <TabsContent value="exports" className="mt-4">
            <ExportsList />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
