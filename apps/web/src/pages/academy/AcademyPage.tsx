import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { AssignmentsTab } from '@/components/academy/AssignmentsTab';
import { AttestationsTab } from '@/components/academy/AttestationsTab';
import { CoursesTab } from '@/components/academy/CoursesTab';
import { MyLearning } from '@/components/academy/MyLearning';
import { useUrlFilters } from '@/components/checklists/list-filters';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList, type SectionItem } from '@/components/common/ResponsiveTabs';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

const P = PERMISSIONS;
type Tab = 'mine' | 'courses' | 'assignments' | 'attestations';

/**
 * «Академия» (ТЗ 2.5.6, 2.5.12): обучение сотрудника и управление курсами и назначениями. Разделы показываются
 * по правам; область данных и сами права проверяет сервер.
 */
export function AcademyPage() {
  const m = useMessages().acad;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = useUrlFilters();
  const items: (SectionItem & { value: Tab })[] = [];
  if (can(P.ACADEMY_READ)) items.push({ value: 'mine', label: m.tabs.mine });
  if (can(P.ACADEMY_MANAGE) || can(P.ACADEMY_ASSIGN))
    items.push({ value: 'courses', label: m.tabs.courses });
  if (can(P.ACADEMY_ASSIGN)) items.push({ value: 'assignments', label: m.tabs.assignments });
  if (can(P.ACADEMY_ASSIGN) || can(P.ACADEMY_ATTEST))
    items.push({ value: 'attestations', label: m.tabs.attestations });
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
          {items.some((i) => i.value === 'mine') ? (
            <TabsContent value="mine" className="pt-4">
              <MyLearning />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'courses') ? (
            <TabsContent value="courses" className="pt-4">
              <CoursesTab filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'assignments') ? (
            <TabsContent value="assignments" className="pt-4">
              <AssignmentsTab filters={filters} />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'attestations') ? (
            <TabsContent value="attestations" className="pt-4">
              <AttestationsTab filters={filters} />
            </TabsContent>
          ) : null}
        </Tabs>
      ) : null}
    </div>
  );
}
