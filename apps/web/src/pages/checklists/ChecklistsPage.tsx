import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { AuditAssignmentsPanel } from '@/components/checklists/AuditAssignmentsPanel';
import { MethodologyPanel } from '@/components/checklists/MethodologyPanel';
import { AuditSummaryPanel } from '@/components/checklists/AuditSummaryPanel';
import { FindingsRegistry } from '@/components/checklists/FindingsRegistry';
import { useUrlFilters } from '@/components/checklists/list-filters';
import { RunsPanel } from '@/components/checklists/RunsPanel';
import { StandardsRegistry } from '@/components/checklists/StandardsRegistry';
import { TemplatesTab } from '@/components/checklists/TemplatesTab';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList, type SectionItem } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const P = PERMISSIONS;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Tab =
  'templates' | 'runs' | 'standards' | 'audits' | 'assignments' | 'findings' | 'methodology';

/**
 * «Чек-листы, стандарты и аудиты» (ТЗ 2.5.8, 2.5.11, 2.5.12): шаблоны, прохождения, реестр стандартов, аудиты и
 * нарушения. Разделы показываются по правам; область данных и сами права проверяет сервер. Фильтры — в адресе.
 */
export function ChecklistsPage() {
  const all = useMessages();
  const m = all.cl;
  const fg = all.fg;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = useUrlFilters();

  const items: (SectionItem & { value: Tab })[] = [];
  if (
    [P.CHECKLISTS_READ, P.CHECKLISTS_TEMPLATES_MANAGE, P.CHECKLISTS_EXECUTE, P.AUDITS_CONDUCT].some(
      (p) => can(p),
    )
  )
    items.push({ value: 'templates', label: m.tabs.templates });
  if (can(P.CHECKLISTS_READ) || can(P.CHECKLISTS_EXECUTE))
    items.push({ value: 'runs', label: m.tabs.runs });
  if (can(P.STANDARDS_READ)) items.push({ value: 'standards', label: m.tabs.standards });
  if (can(P.AUDITS_READ) || can(P.AUDITS_CONDUCT))
    items.push({ value: 'audits', label: m.tabs.audits });
  if (can(P.AUDITS_READ)) {
    items.push({ value: 'assignments', label: fg.assignments.tab });
    items.push({ value: 'findings', label: m.tabs.findings });
    items.push({ value: 'methodology', label: fg.methodology.tab });
  }

  const requested = params.get('tab');
  const tab = (items.find((i) => i.value === requested) ?? items[0])?.value;
  const setTab = (v: string) => setParams({ tab: v }, { replace: true });

  return (
    <div className="space-y-5">
      <PageHeader title={m.title} description={m.subtitle} />
      {tab ? (
        <Tabs value={tab} onValueChange={setTab}>
          <ResponsiveTabsList
            items={items}
            value={tab}
            onValueChange={setTab}
            label={m.sectionsLabel}
          />
          {items.some((i) => i.value === 'templates') ? (
            <TabsContent value="templates" className="pt-4">
              <TemplatesTab filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'runs') ? (
            <TabsContent value="runs" className="pt-4">
              <RunsPanel kind="GENERAL" filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'standards') ? (
            <TabsContent value="standards" className="pt-4">
              <StandardsRegistry filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'audits') ? (
            <TabsContent value="audits" className="space-y-4 pt-4">
              {can(P.AUDITS_READ) ? (
                <AuditSummaryPanel findingsHref="/checklists?tab=findings&severity=CRITICAL&fstatus=OPEN" />
              ) : null}
              <RunsPanel kind="AUDIT" filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'assignments') ? (
            <TabsContent value="assignments" className="pt-4">
              <AuditAssignmentsPanel filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'methodology') ? (
            <TabsContent value="methodology" className="pt-4">
              <MethodologyPanel />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'findings') ? (
            <TabsContent value="findings" className="pt-4">
              <FindingsRegistry
                filters={filters}
                {...(UUID_RE.test(params.get('organizationId') ?? '')
                  ? { organizationId: params.get('organizationId') as string }
                  : {})}
              />
            </TabsContent>
          ) : null}
        </Tabs>
      ) : null}
    </div>
  );
}
