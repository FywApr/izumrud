import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { LoadingSkeleton } from '@/components/common/LoadingSkeleton';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useOrgScope } from '@/components/care/use-org-scope';
import { toApiError } from '@/shared/api/errors';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';
import { AccrualsTab } from './accruals/AccrualsTab';
import { AttributionOverview } from './attribution/AttributionOverview';
import { PayoutsTab } from './payouts/PayoutsTab';
import { ACCRUAL_FILTER_PARAMS } from './reports/export-utils';
import { ReportsTab } from './reports/ReportsTab';
import { DictionariesPanel } from './settings/DictionariesPanel';
import { KpiPlansPanel } from './settings/KpiPlansPanel';
import { PayTermsPanel } from './settings/PayTermsPanel';
import { RatesPanel } from './settings/RatesPanel';
import { TemplatesPanel } from './settings/TemplatesPanel';

/** Вкладки раздела «Зарплата». */
const PAYROLL_TABS = [
  'overview',
  'accruals',
  'payouts',
  'kpi',
  'templates',
  'paySettings',
  'reports',
] as const;
type PayrollTab = (typeof PAYROLL_TABS)[number];

/** Разделы вкладки «Настройки оплаты»: условия оплаты, ставки тренеров, справочники. */
const PAYROLL_SECTIONS = ['payTerms', 'rates', 'dictionaries'] as const;
type PayrollSection = (typeof PAYROLL_SECTIONS)[number];

const SETTINGS_TABS: readonly PayrollTab[] = ['templates', 'kpi', 'paySettings'];

/** «Зарплата»: обзор, начисления, выплаты, KPI, шаблоны мотивации, настройки оплаты и отчёты. */
export function PayrollPage() {
  const m = useMessages().pay;
  const [params, setParams] = useSearchParams();
  const { can } = useAuth();
  const canSettings = can(PERMISSIONS.PAYROLL_SETTINGS_READ);
  const canAttribution = can(PERMISSIONS.PAYROLL_ATTRIBUTION_READ);
  const scope = useOrgScope(PERMISSIONS.PAYROLL_SETTINGS_READ);
  const canAccruals = [
    PERMISSIONS.PAYROLL_READ,
    PERMISSIONS.PAYROLL_CALCULATE,
    PERMISSIONS.PAYROLL_APPROVE,
    PERMISSIONS.PAYROLL_CORRECTIONS_MANAGE,
  ].some((p) => can(p));
  const canPayouts = can(PERMISSIONS.PAYROLL_READ);
  const canExport = can(PERMISSIONS.PAYROLL_EXPORT);
  const visibleTabs = PAYROLL_TABS.filter(
    (k) =>
      (canSettings || !SETTINGS_TABS.includes(k)) &&
      (k !== 'payouts' || canPayouts) &&
      (k !== 'reports' || canExport),
  );
  const requestedSection = params.get('section');
  const isSection = (PAYROLL_SECTIONS as readonly string[]).includes(requestedSection ?? '');
  // Старые ссылки «?tab=templates&section=payTerms» ведут на новую вкладку «Настройки оплаты».
  const requested =
    params.get('tab') === 'templates' && isSection ? 'paySettings' : params.get('tab');
  const tab: PayrollTab = (visibleTabs as readonly string[]).includes(requested ?? '')
    ? (requested as PayrollTab)
    : canSettings
      ? 'templates'
      : canAttribution || !canAccruals
        ? 'overview'
        : 'accruals';
  const section: PayrollSection = isSection ? (requestedSection as PayrollSection) : 'payTerms';
  const setTab = (next: string) => {
    const p = new URLSearchParams();
    p.set('tab', next);
    // Месяц и фильтры «Начислений» сохраняются: «Выплаты» и «Отчёты» работают с тем же периодом и фильтрами.
    for (const k of ACCRUAL_FILTER_PARAMS) {
      const v = params.get(k);
      if (v) p.set(k, v);
    }
    setParams(p, { replace: true });
  };
  const setSection = (next: string) => {
    const p = new URLSearchParams();
    p.set('tab', 'paySettings');
    p.set('section', next);
    setParams(p, { replace: true });
  };
  const organizationId = scope.organizationId;
  const settingsTab = SETTINGS_TABS.includes(tab);

  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {settingsTab && scope.organizations.length > 1 ? (
        <FilterSelect
          label={m.organization}
          value={organizationId}
          onChange={(v) => scope.setOrganizationId(v)}
          options={scope.organizations.map((o) => ({ value: o.id, label: o.name }))}
        />
      ) : null}
      <Tabs value={tab} onValueChange={setTab}>
        <ResponsiveTabsList
          items={visibleTabs.map((k) => ({ value: k, label: m.tabs[k] }))}
          value={tab}
          onValueChange={setTab}
          label={m.tabsLabel}
          listClassName="border-b border-border/70"
          triggerClassName="h-9 data-active:text-primary after:!bg-primary"
        />
        <TabsContent value="overview" className="pt-4">
          {canAttribution ? (
            <AttributionOverview />
          ) : (
            <ErrorState
              variant="forbidden"
              title={m.noAccessTitle}
              description={m.attr.overviewForbidden}
            />
          )}
        </TabsContent>
        <TabsContent value="accruals" className="pt-4">
          <AccrualsTab />
        </TabsContent>
        <TabsContent value="payouts" className="pt-4">
          <PayoutsTab />
        </TabsContent>
        <TabsContent value="reports" className="pt-4">
          <ReportsTab />
        </TabsContent>
        <TabsContent value="kpi" className="pt-4">
          <OrgGate scope={scope}>
            <KpiPlansPanel />
          </OrgGate>
        </TabsContent>
        <TabsContent value="templates" className="space-y-4 pt-4">
          <OrgGate scope={scope}>
            <TemplatesPanel organizationId={organizationId} />
          </OrgGate>
        </TabsContent>
        <TabsContent value="paySettings" className="space-y-4 pt-4">
          <OrgGate scope={scope}>
            <Tabs value={section} onValueChange={setSection}>
              <div className="overflow-x-auto">
                <TabsList aria-label={m.sections.label} className="w-max">
                  {PAYROLL_SECTIONS.map((s) => (
                    <TabsTrigger key={s} value={s}>
                      {m.sections[s]}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <TabsContent value="payTerms" className="pt-3">
                <PayTermsPanel organizationId={organizationId} />
              </TabsContent>
              <TabsContent value="rates" className="pt-3">
                <RatesPanel organizationId={organizationId} />
              </TabsContent>
              <TabsContent value="dictionaries" className="pt-3">
                <DictionariesPanel organizationId={organizationId} />
              </TabsContent>
            </Tabs>
          </OrgGate>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function OrgGate({
  scope,
  children,
}: {
  scope: ReturnType<typeof useOrgScope>;
  children: React.ReactNode;
}) {
  const m = useMessages().pay;
  if (scope.branches.isPending) return <LoadingSkeleton variant="table" />;
  if (scope.branches.isError)
    return (
      <ErrorState
        description={toApiError(scope.branches.error).message}
        onRetry={() => void scope.branches.refetch()}
      />
    );
  if (!scope.organizationId) return <EmptyState title={m.noOrganization} />;
  return <>{children}</>;
}
