import { PERMISSIONS } from '@izumrud/shared';
import { useSearchParams } from 'react-router';
import { useUrlFilters } from '@/components/checklists/list-filters';
import { PageHeader } from '@/components/common/PageHeader';
import { ResponsiveTabsList, type SectionItem } from '@/components/common/ResponsiveTabs';
import { ManagerSheet } from '@/components/timesheet/ManagerSheet';
import { MyTime } from '@/components/timesheet/MyTime';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { useAuth } from '@/shared/auth/auth-context';
import { useMessages } from '@/shared/i18n';

type Tab = 'mine' | 'sheet';

/** «Учёт рабочего времени» (ТЗ 2.5.6): собственные отметки и табель по области руководителя. */
export function TimesheetPage() {
  const m = useMessages().tsh;
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = useUrlFilters();
  const items: (SectionItem & { value: Tab })[] = [];
  if (can(PERMISSIONS.TIMESHEET_SELF)) items.push({ value: 'mine', label: m.tabs.mine });
  if (can(PERMISSIONS.TIMESHEET_READ)) items.push({ value: 'sheet', label: m.tabs.sheet });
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
              <MyTime />
            </TabsContent>
          ) : null}
          {items.some((i) => i.value === 'sheet') ? (
            <TabsContent value="sheet" className="pt-4">
              <ManagerSheet filters={filters} />
            </TabsContent>
          ) : null}
        </Tabs>
      ) : null}
    </div>
  );
}
